import type { ApplyScope, StyleItem } from "@fitting-room/contract";
import { fixedSizeTokens, governedBy, roleOf, sameSet, splitTokens, unique } from "./classes";
import { appendProperty, printJsxValue, printString, quoteOf, rewrite, type TextEdit } from "./edits";
import { Refusal } from "./errors";
import type { Item, StaticItem } from "./evaluate";
import { attribute, type Entry, type KeyEdit, type Raw, type Selection, type Shared, type Usage } from "./system";
import type { Node, Project, SourceFile } from "./project";
import { VariantType } from "./variant-type";

export interface Plan {
  edits: TextEdit[];
  /** 고친 뒤 종류별로 붙어야 하는 클래스 전부. 쓰기 전에 다시 읽어 견준다 */
  expected: Map<string, string[]>;
  /** 고른 자리가 가리켜야 하는 종류 */
  variant: string | null;
}

/** 종류 구분이 없을 때 쓰는 이름 */
export const WHOLE = "";

export const isDanger = (name: string): boolean => /danger|destruct|delete|remove|critical|error/i.test(name);

function requireKnown(tokens: string[]): void {
  const odd = tokens.find((t) => roleOf(t) === "unknown");
  if (odd) throw new Refusal(`Tailwind 기본 클래스가 아닌 "${odd}"가 섞여 있어 안전하게 바꿀 수 없습니다.`);
}

const layoutOf = (tokens: string[]) => tokens.filter((t) => roleOf(t) === "layout");

/** 지금 코드에서 각 종류에 실제로 붙는 클래스 */
export function finalClasses(shared: Shared): Map<string, string[]> {
  const base = shared.base.flatMap((p) => splitTokens(p.text));
  if (!shared.axis) return new Map([[WHOLE, unique(base)]]);
  return new Map(shared.entries.map((e) => [e.name, unique([...base, ...e.tokens])]));
}

export function planEdit(project: Project, selection: Selection, style: StyleItem, scope: ApplyScope): Plan {
  if (selection.problem) throw new Refusal(selection.problem);
  return selection.mode === "raw" ? planRaw(selection, style, scope) : planShared(project, selection, style, scope);
}

function planRaw(raw: Raw, style: StyleItem, scope: ApplyScope): Plan {
  if (scope === "variant") throw new Refusal("공용 컴포넌트를 쓰지 않은 버튼이라 종류 구분이 없습니다.");
  const tokens = raw.pieces.flatMap((p) => splitTokens(p.text));
  requireKnown(tokens);
  const governed = governedBy(fixedSizeTokens(tokens));
  const kept = tokens.filter((t) => roleOf(t) === "layout" || governed(t));
  const look = splitTokens(style.className).filter((t) => !governed(t));
  const final = unique([...kept, ...look]);
  const change = { remove: tokens.filter((t) => !kept.includes(t)), append: look.filter((t) => !kept.includes(t)) };
  if (tokens.length > 0 && sameSet(tokens, final)) return { edits: [], expected: new Map(), variant: null };
  const targets = scope === "all" ? raw.twins : raw.twins.slice(0, 1);
  const edits = targets.flatMap(({ element, pieces }): TextEdit[] => {
    if (pieces.length > 0) return rewrite(pieces, change);
    const existing = attribute(element.node, "className");
    const text = `className=${printJsxValue(final.join(" "), "double")}`;
    if (existing) return [{ file: element.file, start: existing.start, end: existing.end, text }];
    return [insertAttribute(element.file, element.node, text)];
  });
  return { edits, expected: new Map([[WHOLE, final]]), variant: null };
}

export function insertAttribute(file: SourceFile, element: Node, text: string): TextEdit {
  const after = (element.typeArguments ?? element.typeParameters ?? element.name).end as number;
  return { file, start: after, end: after, text: ` ${text}` };
}

function planShared(project: Project, shared: Shared, style: StyleItem, scope: ApplyScope): Plan {
  const { axis, entries, usage } = shared;
  const baseTokens = unique(shared.base.flatMap((p) => splitTokens(p.text)));
  requireKnown(baseTokens);

  if (scope !== "all" && !axis) {
    throw new Refusal("종류(variant) 구분이 없는 공용 버튼이라 모든 버튼을 함께 바꾸는 것만 할 수 있습니다.");
  }
  const current = usage?.variants?.length === 1 ? usage.variants[0]! : null;
  const currentEntry = entries.find((e) => e.name === current);
  if (scope !== "all" && !usage) throw new Refusal("이 버튼을 쓴 자리를 코드에서 찾지 못했습니다.");
  if (scope === "variant" && !currentEntry) throw new Refusal("이 버튼의 종류가 조건이나 변수로 정해져 어떤 종류인지 알 수 없습니다.");

  const governed = governedBy([...shared.others, ...fixedSizeTokens(baseTokens)]);
  const look = splitTokens(style.className).filter((t) => !governed(t));
  const keptBase = baseTokens.filter((t) => roleOf(t) === "layout" || governed(t));
  const before = finalClasses(shared);
  const expected = new Map(before);
  const styled = (own: string[]) => unique([...keptBase, ...layoutOf(own), ...look]);

  const edits: TextEdit[] = [];
  let variant = current;
  let added: string | null = null;
  const targets: Entry[] = [];

  if (scope === "instance") {
    const wanted = styled([]);
    variant = style.id;
    // 이름만 같고 모양이 다른 종류를 덮어쓰면 그 종류를 쓰던 버튼이 함께 바뀐다
    for (let n = 2; before.has(variant) && !sameSet(before.get(variant)!, wanted); n++) variant = `${style.id}${n}`;
    if (!before.has(variant)) {
      added = variant;
      expected.set(variant, wanted);
    }
    edits.push(...planUsage(usage!, variant, current));
  } else if (axis) {
    targets.push(...(scope === "variant" ? [currentEntry!] : entries.filter((e) => !isDanger(e.name))));
    if (targets.length === 0) throw new Refusal("위험을 알리는 버튼만 있어 바꿀 버튼이 없습니다.");
    for (const entry of targets) {
      requireKnown(entry.tokens);
      expected.set(entry.name, styled(entry.tokens));
    }
  } else {
    expected.set(WHOLE, styled([]));
  }

  const changedNames = new Set([...targets.map((t) => t.name), ...(added ? [added] : [])]);
  for (const { when, tokens } of shared.compounds) {
    const names = axis && axis.label in when ? when[axis.label] : [];
    if (tokens.some((t) => roleOf(t) !== "layout") && (!names || names.some((n) => changedNames.has(n)))) {
      throw new Refusal("이 종류에만 따로 붙는 조합 클래스(compoundVariants)가 있어 안전하게 바꿀 수 없습니다.");
    }
  }

  /*
   * 겹치는 클래스가 한 요소에 같이 붙으면 className 순서가 아니라 생성된 CSS 순서가 이긴다.
   * 그래서 BASE에는 모든 종류의 최종 결과에 공통인 클래스만 남기고, 나머지는 필요한 종류로 옮긴다.
   * 종류마다 최종 클래스 집합이 정해지므로 고르지 않은 종류의 모양은 바뀔 수 없다.
   */
  const finals = [...expected.values()];
  const everyone = entries.length === targets.length && !added;
  const nextBase = [...baseTokens, ...(everyone ? look : [])].filter((t) => finals.every((f) => f.includes(t)));
  const moved = baseTokens.filter((t) => !nextBase.includes(t));
  const hoisted = unique(nextBase.filter((t) => !baseTokens.includes(t)));
  if (moved.length > 0 || hoisted.length > 0) {
    if (shared.baseLocked) throw new Refusal(shared.baseLocked);
    if (shared.base.length > 0) edits.push(...rewrite(shared.base, { remove: moved, append: hoisted }));
    else throw new Refusal("공용 클래스 문자열을 찾지 못했습니다.");
  }
  for (const entry of entries) {
    const inBase = new Set(nextBase);
    if (targets.includes(entry)) {
      const wanted = expected.get(entry.name)!.filter((t) => !inBase.has(t));
      // 통째로 다시 써야 종류마다 같은 순서로 적힌다
      if (!sameSet(entry.tokens, wanted)) edits.push(...rewrite(entry.pieces, { remove: entry.tokens, append: wanted }));
    } else {
      edits.push(...rewrite(entry.pieces, { prepend: moved.filter((t) => !entry.tokens.includes(t)) }));
    }
  }
  if (added) {
    const own = expected.get(added)!.filter((t) => !nextBase.includes(t));
    edits.push(...appendProperty(axis!.file, axis!.object, added, own.join(" ")));
    edits.push(...new VariantType(project, shared, added).widen());
  }
  return { edits, expected, variant };
}

function planUsage(usage: Usage, variant: string, current: string | null): TextEdit[] {
  if (!usage.edit) throw new Refusal("이 버튼의 종류가 조건이나 변수로 정해져 있어 이 버튼만 안전하게 바꿀 수 없습니다.");
  const extras = usage.extras.filter((i): i is Exclude<Item, { t: "sep" }> => i.t !== "sep");
  const odd = extras.find((i) => i.t === "unknown" || i.t === "axis" || i.t === "compound" || (i.t === "maybe" && i.tokens.some((t) => roleOf(t) !== "layout")));
  if (odd) throw new Refusal("이 버튼에 덧붙인 className이 조건이나 변수로 정해져 있어 이 버튼만 안전하게 바꿀 수 없습니다.");
  const statics = extras.filter((i): i is StaticItem => i.t === "static");
  const tokens = statics.flatMap((p) => splitTokens(p.text));
  requireKnown(tokens);
  const look = tokens.filter((t) => roleOf(t) === "look");
  const edits: TextEdit[] = [];
  if (look.length > 0) {
    if (statics.some((p) => p.via || p.file !== usage.file || p.node.start < usage.node.start || p.node.end > usage.node.end)) {
      throw new Refusal("이 버튼에 덧붙인 className이 변수로 빠져 있어 이 버튼만 안전하게 바꿀 수 없습니다.");
    }
    // 덧붙여 둔 모양 클래스가 남으면 새 종류와 CSS 순서로 다투게 된다
    const own = attribute(usage.node, "className");
    if (own && look.length === tokens.length && own.value === statics[0]!.node) {
      const start = own.start - /\s*$/.exec(usage.file.text.slice(0, own.start))![0].length;
      edits.push({ file: usage.file, start, end: own.end, text: "" });
    } else edits.push(...rewrite(statics, { remove: look }));
  }
  if (variant !== current) edits.push(editKey(usage, usage.edit, variant));
  return edits;
}

function editKey(usage: Usage, edit: KeyEdit, variant: string): TextEdit {
  const { file, node } = usage;
  if (edit.kind === "attribute") return insertAttribute(file, node, `${edit.prop}="${variant}"`);
  if (edit.kind === "replace") {
    const target = edit.node;
    const jsx = file.parents.get(target)?.type === "JSXAttribute" && target.type === "StringLiteral";
    if (target.type === "JSXExpressionContainer") return { file, start: target.start, end: target.end, text: `"${variant}"` };
    return { file, start: target.start, end: target.end, text: jsx ? printJsxValue(variant, quoteOf(file, target)) : printString(variant, quoteOf(file, target)) };
  }
  const { call, index, prop } = edit.key;
  const value = printString(variant, "double");
  const given = call.arguments[index] as Node | undefined;
  if (given) {
    if (!prop) return { file, start: given.start, end: given.end, text: value };
    if (given.type !== "ObjectExpression") throw new Refusal("넘기는 값이 변수로 정해져 있어 이 버튼만 안전하게 바꿀 수 없습니다.");
    const text = given.properties.length > 0 ? ` ${prop}: ${value},` : ` ${prop}: ${value} `;
    return { file, start: given.start + 1, end: given.properties.length > 0 ? given.start + 1 : given.end - 1, text };
  }
  if (call.arguments.length !== index) throw new Refusal("종류를 넣을 자리를 정할 수 없어 이 버튼만 안전하게 바꿀 수 없습니다.");
  const at = call.end - 1;
  const lead = index > 0 && !/,\s*$/.test(file.text.slice(call.arguments[index - 1].end, at)) ? ", " : "";
  return { file, start: at, end: at, text: lead + (prop ? `{ ${prop}: ${value} }` : value) };
}
