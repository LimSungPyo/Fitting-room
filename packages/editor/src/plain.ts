import { fullRules, getStyle, isTuned, parseStyleClass, printRules, readRules, styleClass } from "@fitting-room/catalog";
import type { CssRule, StyleReach } from "@fitting-room/catalog";
import type { Analysis, ApplyScope, EditResult, PickedElement, ScopeOption, SourceLocation, StyleItem, Tweaks } from "@fitting-room/contract";
import { applyEdits, type TextEdit } from "./edits";
import { Refusal } from "./errors";
import { isDanger } from "./plan";
import type { Project, SourceFile } from "./project";
import { blockOf, type Tuned } from "./stylesheet";
import { isPadding, lockedProps, propsOf, retuneRules, SIZED, SQUARE } from "./tweaks";

/** 종류가 이 값들일 때만(또는 아닐 때만) 붙인다 */
export interface Condition {
  expression: string;
  operator: "===" | "!==";
  values: string[];
}

export interface Entry {
  name: string;
  condition: Condition | null;
}

/** 따옴표 모양과 상관없이 견주려고 큰따옴표로 적는다 */
export function printCondition({ expression, operator, values }: Condition, quote = '"'): string {
  return values.map((value) => `${expression} ${operator} ${quote}${value}${quote}`).join(operator === "===" ? " || " : " && ");
}

/** 클래스를 붙일 수 있는 태그 하나 */
export interface Site {
  file: SourceFile;
  location: SourceLocation;
  /** 이 태그에 클래스를 붙일 수 없는 이유 */
  problem: string | null;
  /** 클래스를 적은 자리 */
  ranges(): { start: number; end: number }[];
  /** 앱이 붙인 클래스 가운데 drop이 참인 것을 빼고 add를 붙인다. condition은 printCondition 결과다 */
  change(add: Entry | null, drop: (name: string, condition: string | null) => boolean): TextEdit[];
}

export interface Use {
  site: Site;
  variant: string | null;
}

export interface PlainSelection {
  /** 공용 컴포넌트가 아니면 null */
  component: {
    name: string;
    definition: SourceLocation;
    hosts: Site[];
    uses: Use[];
    use: Use | null;
    /** 쓴 자리에 붙인 클래스가 버튼까지 가지 않는 이유 */
    closed: string | null;
    variant: { expression: string; values: string[] } | null;
  } | null;
  site: Site;
  twins: Site[];
  /** 여백과 글자 크기를 지켜야 하는지 */
  fit: boolean;
  /** 고친 코드에 맞춰 스타일 파일을 고친다 */
  finish(changes: Changes): void;
}

type FileChange = { before: string; after: string };

/** 한 번의 수정에서 바뀐 파일들 */
export class Changes {
  readonly files = new Map<string, FileChange>();
  /** 파일마다 새로 붙인 클래스 */
  readonly added = new Map<string, Set<string>>();
  readonly tuned: Tuned = new Map();

  constructor(private readonly project: Project) {}

  text(file: string): string {
    return this.files.get(file)?.after ?? this.project.text(file) ?? "";
  }

  set(file: string, after: string): void {
    const before = this.files.get(file)?.before ?? this.project.text(file) ?? "";
    if (before === after) this.files.delete(file);
    else this.files.set(file, { before, after });
  }
}

/** 네모난 아이콘 버튼에 여백을 넣으면 그림이 찌그러진다 */
export const isIcon = ({ rect, text }: Pick<PickedElement, "rect" | "text">): boolean =>
  text.trim().length <= 1 && rect.width <= 64 && Math.abs(rect.width - rect.height) <= 2;

const usesOf = (selection: PlainSelection, scope: ApplyScope): Use[] => {
  const { component } = selection;
  if (!component) return [];
  if (scope === "instance") return component.use ? [component.use] : [];
  if (scope === "variant") return component.uses.filter(({ variant }) => variant !== null && variant === component.use?.variant);
  return component.uses.filter(({ variant }) => !variant || !isDanger(variant));
};

function refuse(problem: string | null): void {
  if (problem) throw new Refusal(problem);
}

function edit(project: Project, selection: PlainSelection, style: StyleItem, scope: ApplyScope): Changes {
  const { component, fit } = selection;
  const changes = new Changes(project);
  const edits = new Map<SourceFile, TextEdit[]>();
  const change = (site: Site, add: Entry | null, drop: Parameters<Site["change"]>[1]) => {
    if (add) refuse(site.problem);
    edits.set(site.file, [...(edits.get(site.file) ?? []), ...site.change(add, drop)]);
    if (add) changes.added.set(site.file.path, (changes.added.get(site.file.path) ?? new Set()).add(add.name));
  };
  const named = (reach: StyleReach) => styleClass(style.id, { reach, fit });

  if (!component) {
    if (scope === "variant") throw new Refusal("공용 컴포넌트를 쓰지 않은 버튼이라 종류 구분이 없습니다.");
    refuse(selection.site.problem);
    for (const site of scope === "all" ? selection.twins : [selection.site]) change(site, { name: named("all"), condition: null }, () => true);
  } else if (scope === "instance") {
    if (!component.use) throw new Refusal("이 버튼을 쓴 자리를 코드에서 찾지 못했습니다.");
    refuse(component.closed);
    change(component.use.site, { name: named("this"), condition: null }, () => true);
  } else {
    const condition = scope === "variant" ? kindCondition(component) : wholeCondition(component);
    const own = condition && printCondition(condition);
    // 위험을 알리는 종류에 따로 입힌 것은 전부 바꾸기에도 남긴다
    const drop = (_name: string, other: string | null) =>
      scope === "variant" ? other === own : !onDanger(other);
    for (const host of component.hosts) change(host, { name: named(scope === "variant" ? "kind" : "all"), condition }, drop);
    // 하나만 따로 바꿔 둔 것이 남으면 고른 범위가 다 바뀌지 않는다
    for (const { site } of usesOf(selection, scope)) change(site, null, (name) => parseStyleClass(name)?.reach === "this");
  }

  return complete(project, selection, changes, edits);
}

function complete(project: Project, selection: PlainSelection, changes: Changes, edits: Map<SourceFile, TextEdit[]>): Changes {
  for (const [file, { after }] of applyEdits([...new Set([...edits.values()].flat())])) changes.set(file, after);
  selection.finish(changes);
  const next = project.withOverlay(new Map([...changes.files].map(([file, { after }]) => [file, after])));
  for (const file of changes.files.keys()) {
    if (/\.([jt]sx?|vue)$/.test(file) && !next.file(file)) throw new Refusal(`고친 ${file}을(를) 다시 읽을 수 없어 적용하지 않았습니다.`);
  }
  for (const [file, names] of changes.added) {
    for (const name of names) if (!changes.text(file).includes(name)) throw new Refusal("고친 결과가 예상과 달라 적용하지 않았습니다.");
  }
  return changes;
}

/** 위험을 알리는 종류에 따로 입힌 것 */
const onDanger = (condition: string | null) => !!condition?.includes(" === ") && isDanger(/"(.*?)"/.exec(condition)?.[1] ?? "");

function wholeCondition({ variant }: NonNullable<PlainSelection["component"]>): Condition | null {
  const dangers = variant?.values.filter(isDanger) ?? [];
  return dangers.length > 0 ? { expression: variant!.expression, operator: "!==", values: dangers } : null;
}

function kindCondition({ variant, use }: NonNullable<PlainSelection["component"]>): Condition {
  if (!variant) throw new Refusal("종류(variant) 구분이 없는 공용 버튼이라 모든 버튼을 함께 바꾸는 것만 할 수 있습니다.");
  if (!use?.variant) throw new Refusal("이 버튼의 종류가 조건이나 변수로 정해져 어떤 종류인지 알 수 없습니다.");
  return { expression: variant.expression, operator: "===", values: [use.variant] };
}

/** 이미 입힌 모양은 두고 조절한 값만 바꾼다. 조절한 모양은 새 클래스로 적어 같은 스타일을 쓰는 다른 버튼을 지킨다 */
function tune(project: Project, selection: PlainSelection, picked: PickedElement, tweaks: Tweaks, scope: ApplyScope): Changes {
  const { component, fit } = selection;
  for (const prop of propsOf(tweaks)) {
    if (isPadding(prop) && isIcon(picked)) throw new Refusal(SQUARE);
    if (fit && scope !== "instance" && (isPadding(prop) || prop === "fontSize")) throw new Refusal(SIZED);
  }
  const changes = new Changes(project);
  const edits = new Map<SourceFile, TextEdit[]>();
  const sources = [...project.all(), ...project.vueFiles()].map((file) => file.text);
  const taken = new Set(sources.flatMap((text) => [...text.matchAll(/fr-tuned(\d+)/g)].map((m) => Number(m[1]))));
  const renamed = new Map<string, string>();

  /** 원래 클래스에 조절한 값을 얹은 새 클래스. 원래 것이 없으면 조절한 값만 담는다 */
  const tunedFrom = (name: string | null, reach: StyleReach, site: Site): string => {
    const key = name ?? `+${reach}`;
    const known = renamed.get(key);
    if (known) return known;
    let number = 1;
    while (taken.has(number)) number++;
    taken.add(number);
    const own = name ? parseStyleClass(name)! : null;
    let title = "세부 조절";
    let rules: CssRule[] = [];
    if (own && !isTuned(own.id)) {
      title = `${getStyle(own.id)!.name}, 세부 조절`;
      rules = fullRules(own.id, own.fit);
    } else if (own) {
      const files = [site.file.path, ...project.names().filter((file) => /\.(css|scss|less|vue)$/.test(file))];
      const block = files.map((file) => blockOf(project.text(file) ?? "", name!)).find(Boolean);
      if (!block) throw new Refusal("전에 조절한 스타일을 파일에서 찾지 못해 이어서 조절할 수 없습니다.");
      ({ title } = block);
      rules = readRules(block.css);
    }
    const next = styleClass(`tuned${number}`, { reach: own?.reach ?? reach });
    changes.tuned.set(next, { title, css: printRules(next, own?.reach ?? reach, retuneRules(rules, tweaks, picked.borderStyle ?? null)) });
    renamed.set(key, next);
    return next;
  };

  const touch = (site: Site, covers: (name: string, condition: string | null) => boolean, slot: { reach: StyleReach; condition: Condition | null } | null) => {
    const own: { name: string; condition: string | null }[] = [];
    site.change(null, (name, condition) => {
      if (covers(name, condition)) own.push({ name, condition });
      return false;
    });
    const wanted = slot?.condition ? printCondition(slot.condition) : null;
    const present = own.some(({ name, condition }) => condition === wanted && parseStyleClass(name)!.reach === slot?.reach);
    if (own.length === 0 && !slot) return;
    refuse(site.problem);
    const names = new Map(own.map(({ name }) => [name, tunedFrom(name, "all", site)]));
    const swap = (text: string) => [...names].reduce((all, [from, to]) => all.replace(new RegExp(`(?<![\\w-])${from}(?![\\w-])`, "g"), to), text);
    const list: TextEdit[] = [];
    const added = [...names.values()];
    if (slot && !present) {
      const name = tunedFrom(null, slot.reach, site);
      added.push(name);
      list.push(...site.change({ name, condition: slot.condition }, () => false).map((item) => ({ ...item, text: swap(item.text) })));
    }
    for (const { start, end } of site.ranges()) {
      if (list.some((item) => item.file === site.file && item.start < end && item.end > start)) continue;
      const text = site.file.text.slice(start, end);
      if (swap(text) !== text) list.push({ file: site.file, start, end, text: swap(text) });
    }
    edits.set(site.file, [...(edits.get(site.file) ?? []), ...list]);
    changes.added.set(site.file.path, new Set([...(changes.added.get(site.file.path) ?? []), ...added]));
  };

  if (!component) {
    if (scope === "variant") throw new Refusal("공용 컴포넌트를 쓰지 않은 버튼이라 종류 구분이 없습니다.");
    for (const site of scope === "all" ? selection.twins : [selection.site]) touch(site, () => true, { reach: "all", condition: null });
  } else if (scope === "instance") {
    if (!component.use) throw new Refusal("이 버튼을 쓴 자리를 코드에서 찾지 못했습니다.");
    refuse(component.closed);
    touch(component.use.site, () => true, { reach: "this", condition: null });
  } else {
    const condition = scope === "variant" ? kindCondition(component) : wholeCondition(component);
    const own = condition && printCondition(condition);
    const covers = (_name: string, other: string | null) => (scope === "variant" ? other === own : !onDanger(other));
    for (const host of component.hosts) touch(host, covers, { reach: scope === "variant" ? "kind" : "all", condition });
    // 하나만 따로 입힌 것도 고른 범위에 들어간다
    for (const { site } of usesOf(selection, scope)) touch(site, (name) => parseStyleClass(name)?.reach === "this", null);
  }
  return complete(project, selection, changes, edits);
}

const listed = (changes: Changes): EditResult["files"] => [...changes.files].map(([file, change]) => ({ file, ...change }));

export const planPlainTweak = (project: Project, selection: PlainSelection, picked: PickedElement, tweaks: Tweaks, scope: ApplyScope): EditResult["files"] =>
  listed(tune(project, selection, picked, tweaks, scope));

export function planPlain(project: Project, selection: PlainSelection, style: StyleItem, scope: ApplyScope): EditResult["files"] {
  return listed(edit(project, selection, style, scope));
}

export function analyzePlain(project: Project, selection: PlainSelection, picked: PickedElement, sample: StyleItem): Analysis {
  const { component, site, twins } = selection;
  const scopes = (["instance", "variant", "all"] as const).map((scope): ScopeOption => {
    const sites = component ? usesOf(selection, scope).map((use) => use.site) : scope === "all" ? twins : scope === "instance" ? [site] : [];
    const found = { scope, usageCount: sites.length, usages: sites.map((item) => item.location) };
    try {
      edit(project, selection, sample, scope);
      const locked = lockedProps((tweaks) => tune(project, selection, picked, tweaks, scope));
      return { ...found, available: true, locked };
    } catch (error) {
      if (error instanceof Refusal) return { ...found, available: false, reason: error.message };
      throw error;
    }
  });
  return {
    componentName: component?.name ?? null,
    definition: component?.definition ?? null,
    usage: component ? (component.use?.site.location ?? null) : site.location,
    currentVariant: component?.use?.variant ?? null,
    scopes,
  };
}
