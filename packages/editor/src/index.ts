import { randomUUID } from "node:crypto";
import type { Analysis, ApplyScope, Editor, EditResult, PickedElement, ScopeOption, SourceLocation } from "@fitting-room/contract";
import { getStyle, styles } from "@fitting-room/catalog";
import { sameSet, splitTokens, unique } from "./classes";
import { applyEdits, type TextEdit } from "./edits";
import { Refusal } from "./errors";
import { History, revertAll } from "./history";
import { dependencies, selectJsx } from "./jsx";
import { analyzePlain, planPlain, planPlainTweak, type PlainSelection } from "./plain";
import { finalClasses, isDanger, planEdit, WHOLE, type Change, type Plan } from "./plan";
import { Project, type ParseCache } from "./project";
import { locate, Selector, type Selection } from "./system";
import { lockedProps } from "./tweaks";
import { selectVue } from "./vue";

const SCOPES: ApplyScope[] = ["instance", "variant", "all"];

function usagesFor(selection: Selection, scope: ApplyScope): SourceLocation[] {
  if (selection.mode === "raw") {
    const twins = scope === "all" ? selection.twins : scope === "instance" ? selection.twins.slice(0, 1) : [];
    return twins.map(({ element }) => locate(element.file, element.node));
  }
  const { usage, usages, axis } = selection;
  if (scope === "instance") return usage ? [locate(usage.file, usage.node)] : [];
  const current = usage?.variants?.length === 1 ? usage.variants[0]! : null;
  const matched = usages.filter(({ variants }) => {
    if (scope === "variant") return current !== null && !!variants?.includes(current);
    return !axis || !variants || variants.some((v) => !isDanger(v));
  });
  return matched.map((u) => locate(u.file, u.node));
}

/** 고친 코드를 처음부터 다시 읽어, 계획한 클래스가 그대로 나오는지 확인한다 */
function verify(project: Project, picked: PickedElement, selection: Selection, plan: Plan, after: Map<string, string>): void {
  const next = project.withOverlay(after);
  for (const file of after.keys()) {
    if (!next.file(file)) throw new Refusal(`고친 ${file}을(를) 다시 읽을 수 없어 적용하지 않았습니다.`);
  }
  const chain = picked.chain.map((link) => ({ ...link, location: link.location && shift(project, link.location, plan.edits, after) }));
  const result = new Selector(next).select({ chain });
  const same =
    result.mode === "raw"
      ? sameSet(unique(result.pieces.flatMap((p) => splitTokens(p.text))), plan.expected.get(WHOLE) ?? [])
      : [...plan.expected].every(([name, tokens]) => sameSet(finalClasses(result).get(name) ?? [], tokens)) &&
        finalClasses(result).size === plan.expected.size &&
        (plan.variant === null || result.usage?.variants?.[0] === plan.variant) &&
        selection.mode === "shared" &&
        result.usages.length === selection.usages.length;
  if (result.mode !== selection.mode || result.problem || !same) {
    throw new Refusal("고친 결과가 예상과 달라 적용하지 않았습니다.");
  }
}

/** 앞쪽 수정으로 밀린 만큼 요소 위치를 옮긴다 */
function shift(project: Project, at: SourceLocation, edits: TextEdit[], after: Map<string, string>): SourceLocation {
  const file = project.file(at.file);
  const text = file && after.get(file.path);
  if (!file || !text) return at;
  let offset = file.text.split("\n").slice(0, at.line - 1).reduce((sum, line) => sum + line.length + 1, 0) + at.column - 1;
  const original = offset;
  for (const edit of edits) {
    if (edit.file === file && edit.end <= original) offset += edit.text.length - (edit.end - edit.start);
  }
  const lines = text.slice(0, offset).split("\n");
  return { file: at.file, line: lines.length, column: lines.at(-1)!.length + 1 };
}

function availability(project: Project, selection: Selection, scope: ApplyScope): Pick<ScopeOption, "available" | "reason" | "locked"> {
  try {
    // 스타일에 따라 옮겨야 할 클래스가 달라지므로 모두 될 때만 고를 수 있다고 답한다
    for (const style of styles) planEdit(project, selection, { style }, scope);
    return { available: true, locked: lockedProps((tweaks) => planEdit(project, selection, { tweaks }, scope)) };
  } catch (error) {
    if (error instanceof Refusal) return { available: false, reason: error.message };
    throw error;
  }
}

/** 무엇을 쓰는지 적혀 있지 않은 폴더는 Tailwind를 쓴다고 본다 */
function usesTailwind(project: Project): boolean {
  const names = Object.keys(dependencies(project));
  if (!names.includes("react")) return true;
  if (names.some((name) => /^(@tailwindcss\/|tailwindcss$)/.test(name))) return true;
  // 모노레포에서는 위 폴더에만 적혀 있기도 하다
  return project.names().some((name) => name.endsWith(".css") && /@tailwind\s|@import\s+["']tailwindcss/.test(project.text(name) ?? ""));
}

/** Tailwind 클래스 대신 일반 CSS로 고칠 것이면 그 선택을 준다 */
function selectPlain(project: Project, picked: PickedElement): PlainSelection | null {
  const at = picked.chain.find(({ location }) => location)?.location;
  if (at?.file.endsWith(".vue")) return selectVue(project, picked);
  return usesTailwind(project) ? null : selectJsx(project, picked);
}

function analyze(project: Project, picked: PickedElement): Analysis {
  let selection: Selection;
  try {
    const plain = selectPlain(project, picked);
    if (plain) return analyzePlain(project, plain, picked, styles[0]!);
    selection = new Selector(project).select(picked);
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    const reason = error.message;
    return {
      componentName: null, definition: null, usage: null, currentVariant: null,
      scopes: SCOPES.map((scope) => ({ scope, available: false, reason, usageCount: 0, usages: [] })),
    };
  }
  const scopes = SCOPES.map((scope): ScopeOption => {
    const usages = usagesFor(selection, scope);
    return { scope, ...availability(project, selection, scope), usageCount: usages.length, usages };
  });
  if (selection.mode === "raw") {
    const { file, node } = selection.element;
    return { componentName: null, definition: null, usage: locate(file, node), currentVariant: null, scopes };
  }
  const { name, definition, usage } = selection;
  return {
    componentName: name,
    definition: locate(definition.file, definition.node),
    usage: usage && locate(usage.file, usage.node),
    currentVariant: usage?.variants?.length === 1 ? usage.variants[0]! : null,
    scopes,
  };
}

function prepare(project: Project, picked: PickedElement, change: Change, scope: ApplyScope): EditResult["files"] {
  const plain = selectPlain(project, picked);
  if (plain) return "style" in change ? planPlain(project, plain, change.style, scope) : planPlainTweak(project, plain, picked, change.tweaks, scope);
  const selection = new Selector(project).select(picked);
  const plan = planEdit(project, selection, change, scope);
  const files = applyEdits(plan.edits);
  if (files.size > 0) verify(project, picked, selection, plan, new Map([...files].map(([file, { after }]) => [file, after])));
  return [...files].map(([file, change]) => ({ file, ...change }));
}

export function createEditor(): Editor {
  const caches = new Map<string, ParseCache>();
  const histories = new Map<string, History>();
  let queue: Promise<unknown> = Promise.resolve();

  // 수정이 겹치면 앞선 결과를 모른 채 덮어쓸 수 있어 한 번에 하나씩 처리한다
  function run<T>(projectDir: string, task: (project: Project, history: History) => T): Promise<T> {
    const result = queue.then(() => {
      const root = new Project(projectDir, new Map()).root;
      if (!caches.has(root)) caches.set(root, new Map());
      if (!histories.has(root)) histories.set(root, new History());
      return task(new Project(root, caches.get(root)!), histories.get(root)!);
    });
    queue = result.catch(() => {});
    return result;
  }

  const write = (projectDir: string, picked: PickedElement, scope: ApplyScope, change: () => Change) =>
    run(projectDir, (project, history) => {
      const edit: EditResult = { editId: randomUUID(), files: prepare(project, picked, change(), scope) };
      // 이미 같은 모양이면 되돌릴 것도 없다
      if (edit.files.length > 0) history.commit(project, edit);
      return edit;
    });

  return {
    analyze: (projectDir, picked) => run(projectDir, (project) => analyze(project, picked)),
    apply: (projectDir, picked, styleId, scope) =>
      write(projectDir, picked, scope, () => {
        const style = getStyle(styleId);
        if (!style) throw new Refusal(`"${styleId}" 스타일을 찾을 수 없습니다.`);
        return { style };
      }),
    adjust: (projectDir, picked, tweaks, scope) => write(projectDir, picked, scope, () => ({ tweaks })),
    undo: (projectDir) => run(projectDir, (project, history) => history.undo(project)),
    redo: (projectDir) => run(projectDir, (project, history) => history.redo(project)),
    changes: (projectDir) => run(projectDir, (project, history) => history.changes(project)),
    edits: (projectDir) => run(projectDir, (_project, history) => history.edits),
    revert: (projectDir, edits) => run(projectDir, (project) => revertAll(project, edits)),
    forget: (projectDir) =>
      run(projectDir, (project) => {
        histories.delete(project.root);
        caches.delete(project.root);
      }),
  };
}
