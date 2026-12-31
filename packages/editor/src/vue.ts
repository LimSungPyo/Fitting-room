import path from "node:path";
import { parseStyleClass } from "@fitting-room/catalog";
import type { PickedElement, SourceLocation } from "@fitting-room/contract";
import { newline, type TextEdit } from "./edits";
import { Refusal } from "./errors";
import { isIcon, printCondition, type Changes, type Entry, type PlainSelection, type Site, type Use } from "./plain";
import type { Project, SourceFile } from "./project";
import { variantProp, vueProps, type Props } from "./props";
import { boundAttribute, contentRange, expressionOf, hasDirective, parseSfc, staticAttribute, type ElementNode, type Sfc } from "./sfc";
import { mentions, updateStylesheet } from "./stylesheet";

const parsed = new WeakMap<SourceFile, Sfc | null>();
function sfcOf(file: SourceFile): Sfc | null {
  if (!parsed.has(file)) parsed.set(file, parseSfc(file.text));
  return parsed.get(file)!;
}

const pascal = (tag: string) => tag.replace(/(^|-)(\w)/g, (_, _dash, letter: string) => letter.toUpperCase());
const kebab = (name: string) => name.replace(/\B([A-Z])/g, "-$1").toLowerCase();
const isDangerTag = (node: ElementNode) =>
  ["type", "variant", "color", "kind", "severity"].some((name) => /danger|destruct|error/i.test(staticAttribute(node, name)?.value?.content ?? ""));

function locationOf(file: SourceFile, node: ElementNode): SourceLocation {
  return { file: file.path, line: node.loc.start.line, column: node.loc.start.column };
}

// ── :class에 붙인 것 읽고 쓰기 ─────────────────────────
const OWN = /\{ (?<quote>["'])(?<name>fr-[\w-]+)\k<quote>: (?<condition>[^{}]*?) \}/;

interface Bound {
  /** 원래 있던 식 */
  rest: string | null;
  own: { name: string; condition: string }[];
}

function readBound(expression: string | null): Bound {
  if (expression === null) return { rest: null, own: [] };
  const text = expression.trim();
  let body = text.startsWith("[") && text.endsWith("]") ? text.slice(1, -1) : text;
  const own: Bound["own"] = [];
  // 앱은 언제나 맨 뒤에 붙이므로 뒤에서부터 떼어 낸다
  for (let m; (m = new RegExp(`(?:^|, )${OWN.source}$`).exec(body)) && parseStyleClass(m.groups!.name!); body = body.slice(0, m.index)) {
    own.unshift({ name: m.groups!.name!, condition: m.groups!.condition!.replaceAll("'", '"') });
  }
  if (own.length > 0) return { rest: body || null, own };
  return { rest: expression, own: [] };
}

function changeClass(file: SourceFile, node: ElementNode, add: Entry | null, drop: Parameters<Site["change"]>[1]): TextEdit[] {
  const edits: TextEdit[] = [];
  const nameEnd = node.loc.start.offset + 1 + node.tag.length;
  const remove = (loc: ElementNode["loc"]) => {
    const start = loc.start.offset - /\s*$/.exec(file.text.slice(0, loc.start.offset))![0].length;
    edits.push({ file, start, end: loc.end.offset, text: "" });
  };

  const fixed = staticAttribute(node, "class");
  const before = fixed?.value?.content ?? "";
  // 사람이 적은 클래스의 줄바꿈과 공백은 그대로 둔다
  let after = before.replace(/(\s*)(\S+)/g, (all, _space, token: string) => (parseStyleClass(token) && drop(token, null) ? "" : all));
  if (add && !add.condition) after = after.trim() ? `${after.trimEnd()} ${add.name}${/\s*$/.exec(after)![0]}` : add.name;
  if (after !== before) {
    if (!after.trim()) remove(fixed!.loc);
    else if (fixed) edits.push({ file, start: fixed.loc.start.offset, end: fixed.loc.end.offset, text: `class=${quoted(after, fixed.loc.source)}` });
    else edits.push({ file, start: nameEnd, end: nameEnd, text: ` class="${after}"` });
  }

  const bound = boundAttribute(node, "class");
  const expression = expressionOf(bound);
  const { rest, own } = readBound(expression);
  const kept = own.filter(({ name, condition }) => !drop(name, condition));
  if (add?.condition) kept.push({ name: add.name, condition: printCondition(add.condition) });
  if (kept.length !== own.length || add?.condition) {
    const outer = bound && bound.loc.source.endsWith("'") ? "'" : '"';
    const quote = outer === "'" ? '"' : "'";
    const items = kept.map(({ name, condition }) => `{ ${quote}${name}${quote}: ${condition.replaceAll('"', quote)} }`);
    const value = items.length === 0 ? rest : rest === null && items.length === 1 ? items[0]! : `[${[...(rest === null ? [] : [rest]), ...items].join(", ")}]`;
    if (bound && value === null) remove(bound.loc);
    else if (bound?.exp) edits.push({ file, start: bound.exp.loc.start.offset, end: bound.exp.loc.end.offset, text: value! });
    else if (value !== null) edits.push({ file, start: nameEnd, end: nameEnd, text: ` :class="${value}"` });
  }
  return edits;
}

const quoted = (value: string, source: string) => (source.endsWith("'") ? `'${value}'` : `"${value}"`);

// ── 컴포넌트 찾기 ─────────────────────────────────────
class VueProject {
  private readonly found = new Map<ElementNode, string | null>();
  private byName: Map<string, string[]> | null = null;

  constructor(readonly project: Project) {}

  /** 태그가 가리키는 프로젝트 안 .vue 파일 */
  componentOf(file: SourceFile, node: ElementNode): string | null {
    let target = this.found.get(node);
    if (target === undefined) this.found.set(node, (target = this.resolve(file, node)));
    return target;
  }

  private resolve(file: SourceFile, { tag, tagType }: ElementNode): string | null {
    if (tagType !== 1 && !tag.includes("-")) return null;
    const name = pascal(tag);
    for (const local of [tag, name, name[0]!.toLowerCase() + name.slice(1)]) {
      const binding = this.project.lookup(file, local, file.program);
      if (!binding) continue;
      const target = this.project.define(file, local, file.program)?.file.path;
      return target?.endsWith(".vue") ? target : null;
    }
    // import 없이 쓰면 전역으로 등록한 것이다. 이름이 같은 파일이 하나뿐일 때만 믿는다
    if (!this.byName) {
      this.byName = new Map();
      for (const item of this.project.names().filter((n) => n.endsWith(".vue"))) {
        const base = path.posix.basename(item, ".vue");
        const key = pascal(base === "index" ? path.posix.basename(path.posix.dirname(item)) : base);
        this.byName.set(key, [...(this.byName.get(key) ?? []), item]);
      }
    }
    const same = this.byName.get(name) ?? [];
    return same.length === 1 ? same[0]! : null;
  }

  *elements(): Generator<{ file: SourceFile; node: ElementNode }> {
    for (const file of this.project.vueFiles()) for (const node of sfcOf(file)?.elements ?? []) yield { file, node };
  }

  site(file: SourceFile, node: ElementNode): Site {
    const template = sfcOf(file)!.template!;
    const lang = staticAttribute(template, "lang")?.value?.content;
    return {
      file,
      location: locationOf(file, node),
      problem:
        lang && lang !== "html"
          ? `템플릿이 ${lang}로 적혀 있어 고칠 수 없습니다.`
          : boundAttribute(node, "class") && !expressionOf(boundAttribute(node, "class"))
            ? ":class에 값이 없어 안전하게 바꿀 수 없습니다."
            : null,
      ranges: () =>
        [staticAttribute(node, "class")?.loc, boundAttribute(node, "class")?.exp?.loc].flatMap((loc) => (loc ? [{ start: loc.start.offset, end: loc.end.offset }] : [])),
      change: (add, drop) => changeClass(file, node, add, drop),
    };
  }
}

function findNode(project: Project, at: SourceLocation | null | undefined): { file: SourceFile; node: ElementNode } | null {
  const file = at?.file.endsWith(".vue") ? project.file(at.file) : null;
  const line = (file && sfcOf(file)?.elements.filter(({ loc }) => loc.start.line === at!.line)) || [];
  // 앞쪽을 고쳐 칸이 밀렸어도 그 줄에 태그가 하나면 틀릴 수 없다
  const node = line.find(({ loc }) => loc.start.column === at!.column) ?? (line.length === 1 ? line[0] : undefined);
  return file && node ? { file, node } : null;
}

/** 템플릿 맨 바깥 태그들. v-if로 갈리면 갈래를 모두 준다. 여러 개를 나란히 그리면 null */
function rootsOf({ template }: Sfc): ElementNode[] | null {
  const children = (template?.children ?? []).filter((child) => child.type !== 3 && !(child.type === 2 && !child.content.trim()));
  const elements = children.filter((child): child is ElementNode => child.type === 1);
  if (elements.length !== children.length || elements.length === 0) return null;
  if (elements.some((node) => node.tag === "template" || node.tag === "slot" || hasDirective(node, /^for$/))) return null;
  return elements.slice(1).every((node) => hasDirective(node, /^else(-if)?$/)) ? elements : null;
}

const holdsSlot = (sfc: Sfc, host: ElementNode) =>
  sfc.elements.some((node) => {
    if (node.tag !== "slot") return false;
    for (let at: ElementNode | undefined = node; at; at = sfc.parents.get(at)) if (at === host) return true;
    return false;
  });

function variantOf(node: ElementNode, name: string, props: Props): string | null {
  for (const attribute of [name, kebab(name)]) {
    const fixed = staticAttribute(node, attribute);
    if (fixed) return fixed.value?.content ?? null;
    const bound = boundAttribute(node, attribute);
    if (bound) return /^\s*(["'`])([\w-]+)\1\s*$/.exec(expressionOf(bound) ?? "")?.[2] ?? null;
  }
  // v-bind="…"로 한꺼번에 넘긴 것에 종류가 들어 있을 수 있다
  if (node.props.some((p) => p.type === 7 && p.name === "bind" && !p.arg)) return null;
  return props.get(name)?.fallback ?? null;
}

function finish(changes: Changes): void {
  for (const file of [...changes.files.keys()]) {
    if (!file.endsWith(".vue")) continue;
    const text = changes.text(file);
    const sfc = parseSfc(text);
    if (!sfc?.template) throw new Refusal(`고친 ${file}을(를) 다시 읽을 수 없어 적용하지 않았습니다.`);
    const template = sfc.template.loc.source;
    const needed = [...(changes.added.get(file) ?? [])];
    const isUsed = (name: string) => mentions(template, name);
    const eol = newline({ text });
    const block = sfc.styles.find(
      (style) => staticAttribute(style, "scoped") && !staticAttribute(style, "src") && !/^(sass|styl|stylus)$/.test(staticAttribute(style, "lang")?.value?.content ?? ""),
    );
    if (!block) {
      const css = updateStylesheet("", needed, isUsed, changes.tuned);
      if (css) changes.set(file, `${text}${text.endsWith("\n") ? "" : eol}${eol}<style scoped>${eol}${css.replaceAll(/\r?\n/g, eol)}</style>${eol}`);
      continue;
    }
    const { start, end } = contentRange(block);
    const content = updateStylesheet(text.slice(start, end), needed, isUsed, changes.tuned);
    // 앱이 만든 스타일만 있던 자리라면 태그까지 치운다
    if (!content.trim() && text.slice(start, end).trim()) {
      const lead = text.slice(0, block.loc.start.offset);
      changes.set(file, lead.replace(/(\r?\n)\r?\n$/, "$1") + text.slice(block.loc.end.offset).replace(/^\r?\n/, ""));
    } else changes.set(file, text.slice(0, start) + content + text.slice(end));
  }
}

export function selectVue(project: Project, picked: PickedElement): PlainSelection {
  const first = findNode(project, picked.chain[0]?.location);
  if (!first) throw new Refusal("화면에서 고른 요소를 코드에서 찾지 못했습니다. 화면을 새로 고친 뒤 다시 골라 주세요.");
  const vue = new VueProject(project);
  const { file, node } = first;
  if (node.tag === "component") throw new Refusal("무엇을 그릴지 코드로 정하는 태그(component)라 안전하게 바꿀 수 없습니다.");
  if (vue.componentOf(file, node)) throw new Refusal("이 컴포넌트가 그리는 버튼을 코드에서 정확히 찾지 못했습니다.");
  const sfc = sfcOf(file)!;
  const site = vue.site(file, node);
  const roots = rootsOf(sfc);
  const isRoot = !!roots?.includes(node);

  const uses: Use[] = [];
  let component: PlainSelection["component"] = null;
  const icon = isIcon(picked);
  let fit = icon || !!(staticAttribute(node, "size") ?? boundAttribute(node, "size"));

  if (isRoot || holdsSlot(sfc, node)) {
    const props = vueProps(project, file);
    const name = variantProp(props);
    const outer = findNode(project, picked.chain[1]?.location);
    for (const item of vue.elements()) {
      if (vue.componentOf(item.file, item.node) === file.path) {
        uses.push({ site: vue.site(item.file, item.node), variant: name && variantOf(item.node, name, props) });
      }
    }
    if (uses.length > 0) {
      const at = outer && locationOf(outer.file, outer.node);
      const use = uses.find(({ site: { location } }) => at && location.file === at.file && location.line === at.line && location.column === at.column) ?? null;
      const values = name ? [...new Set([...props.get(name)!.values, ...uses.flatMap(({ variant }) => variant ?? [])])] : [];
      const hosts = isRoot ? roots!.filter((root) => root.tagType === node.tagType || /^(a|button)$/.test(root.tag)) : [node];
      fit = icon || [...props.keys()].some((key) => /^size$/i.test(key));
      const closed = !isRoot
        ? "버튼이 컴포넌트의 맨 바깥 태그가 아니라서 이 버튼만 따로 바꿀 수 없습니다."
        : /inheritAttrs\s*:\s*false/.test(file.text)
          ? "컴포넌트가 밖에서 준 class를 맨 바깥 태그에 붙이지 않아(inheritAttrs: false) 이 버튼만 따로 바꿀 수 없습니다."
          : null;
      component = {
        name: path.posix.basename(file.path, ".vue"),
        definition: { file: file.path, line: 1, column: 1 },
        hosts: hosts.map((host) => vue.site(file, host)),
        uses,
        use,
        closed,
        variant: name ? { expression: /^[a-z_$][\w$]*$/i.test(name) ? name : `$props['${name}']`, values } : null,
      };
    }
  }

  const twins = [site];
  if (!component) {
    const look = (at: ElementNode) => {
      const fixed = (staticAttribute(at, "class")?.value?.content ?? "").split(/\s+/).filter((token) => token && !parseStyleClass(token));
      return `${fixed.join(" ")}|${readBound(expressionOf(boundAttribute(at, "class"))).rest ?? ""}`;
    };
    for (const item of vue.elements()) {
      if (item.node === node || kebab(item.node.tag) !== kebab(node.tag) || look(item.node) !== look(node) || isDangerTag(item.node)) continue;
      const other = vue.site(item.file, item.node);
      if (!other.problem) twins.push(other);
    }
  }
  return { component, site, twins, fit, finish };
}
