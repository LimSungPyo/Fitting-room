import type { SourceLocation } from "@fitting-room/contract";
import { NodeTypes, parse, type ElementNode, type TemplateChildNode } from "@vue/compiler-dom";
import { toProjectPath } from "./paths";
import type { PathMapping, VueLevel } from "./types";

export const VUE_PREFIX = "vue:";

type AstNode = TemplateChildNode;

/** 템플릿의 한 자리가 화면에서 무엇이 되는지 */
type Unit =
  | { kind: "text" | "comment" }
  | { kind: "node"; node: ElementNode }
  | { kind: "for"; item: Unit }
  /** 여러 개를 묶은 Fragment */
  | { kind: "list"; units: Unit[] }
  | { kind: "if"; branches: Unit[]; first: number };

interface Skip {
  if?: boolean;
  for?: boolean;
}

const directive = (node: ElementNode, name: RegExp) => node.props.find((p) => p.type === NodeTypes.DIRECTIVE && name.test(p.name));
const isBlank = (node: AstNode) => node.type === NodeTypes.TEXT && !node.content.trim();
const isElement = (node: AstNode | undefined): node is ElementNode => node?.type === NodeTypes.ELEMENT;
const isTemplate = (node: ElementNode) => node.tag === "template";

/** Vue 컴파일러가 자식 여러 개를 Fragment로 묶는 규칙과 같다 */
function wrap(children: AstNode[], skip: Skip = {}): Unit {
  const only = children.length === 1 ? children[0] : undefined;
  if (!isElement(only)) return { kind: "list", units: unitsOf(children) };
  return unitOf(only, skip);
}

function unitOf(node: ElementNode, skip: Skip): Unit {
  if (!skip.for && directive(node, /^for$/)) {
    return { kind: "for", item: isTemplate(node) ? wrap(node.children) : unitOf(node, { if: true, for: true }) };
  }
  if (node.tag === "slot") return { kind: "list", units: unitsOf(node.children) };
  return { kind: "node", node };
}

function unitsOf(nodes: AstNode[]): Unit[] {
  const units: Unit[] = [];
  let first = 0;
  for (let index = 0; index < nodes.length; index++) {
    const node = nodes[index]!;
    if (node.type === NodeTypes.TEXT || node.type === NodeTypes.INTERPOLATION) {
      if (units.at(-1)?.kind !== "text" || !isTextLike(nodes[index - 1])) units.push({ kind: "text" });
    } else if (node.type === NodeTypes.COMMENT) units.push({ kind: "comment" });
    else if (isElement(node)) {
      if (!directive(node, /^if$/)) {
        units.push(unitOf(node, {}));
        continue;
      }
      const branches = [branchOf(node, [])];
      for (let next = index + 1; next < nodes.length; next++) {
        const candidate = nodes[next]!;
        if (isBlank(candidate) || candidate.type === NodeTypes.COMMENT) continue;
        if (!isElement(candidate) || !directive(candidate, /^else(-if)?$/)) break;
        branches.push(branchOf(candidate, nodes.slice(index + 1, next).filter((n) => n.type === NodeTypes.COMMENT)));
        index = next;
      }
      units.push({ kind: "if", branches, first });
      first += branches.length;
    }
  }
  return units;
}

const isTextLike = (node: AstNode | undefined) => node?.type === NodeTypes.TEXT || node?.type === NodeTypes.INTERPOLATION;

function branchOf(node: ElementNode, comments: AstNode[]): Unit {
  if (isTemplate(node) && !directive(node, /^for$/)) return wrap([...comments, ...node.children]);
  const own = unitOf(node, { if: true });
  return comments.length > 0 ? { kind: "list", units: [...comments.map((): Unit => ({ kind: "comment" })), own] } : own;
}

function matches(unit: Unit, code: string): boolean {
  switch (unit.kind) {
    case "text":
      return code === "t";
    case "comment":
      return code === "c";
    case "for":
    case "list":
      return code === "f";
    case "if":
      return code === "c" || unit.branches.some((branch) => matches(branch, code));
    case "node":
      // 등록하지 않은 이름은 커스텀 엘리먼트로 그려진다
      return code === "x" ? /[A-Z-]|^component$|\./.test(unit.node.tag) || unit.node.tagType === 1 : code === `e:${unit.node.tag}`;
  }
}

/** v-if에서 실제로 그려진 갈래를 고른다 */
function settle(unit: Unit, code: string, key: VueLevel["key"]): Unit | null {
  if (unit.kind !== "if") return matches(unit, code) ? unit : null;
  const keyed = typeof key === "number" ? unit.branches[key - unit.first] : undefined;
  if (keyed && matches(keyed, code)) return keyed;
  const fitting = unit.branches.filter((branch) => matches(branch, code));
  return fitting.length === 1 ? fitting[0]! : null;
}

function childLists(unit: Unit, slot: string | null): Unit[][] {
  if (unit.kind === "list") return [unit.units];
  if (unit.kind !== "node") return [];
  const { node } = unit;
  if (node.tagType !== 1) return [unitsOf(node.children)];
  const slotName = (at: ElementNode) => {
    const found = directive(at, /^slot$/);
    if (found?.type !== NodeTypes.DIRECTIVE) return null;
    return found.arg?.type === NodeTypes.SIMPLE_EXPRESSION ? (found.arg.isStatic ? found.arg.content : null) : "default";
  };
  const named = node.children.filter((child): child is ElementNode => isElement(child) && isTemplate(child) && !!directive(child, /^slot$/));
  const rest = node.children.filter((child) => !named.includes(child as ElementNode));
  const lists: { name: string | null; children: AstNode[] }[] = named.map((child) => ({ name: slotName(child), children: child.children }));
  if (rest.some((child) => !isBlank(child))) {
    lists.push({ name: directive(node, /^slot$/) ? slotName(node) : "default", children: rest.filter((child) => child.type !== NodeTypes.COMMENT) });
    if (rest.some((child) => child.type === NodeTypes.COMMENT)) lists.push({ name: "default", children: rest });
  }
  const wanted = slot?.replace(/^_/, "").replace(/_fb$/, "");
  return lists.filter(({ name }) => wanted === undefined || name === null || name === wanted).map(({ children }) => unitsOf(children));
}

function step(units: Unit[], level: VueLevel): Unit | null {
  const { items, index, key } = level;
  if (!items || items.length !== units.length || !items.every((code, i) => matches(units[i]!, code))) return null;
  return settle(units[index]!, items[index]!, key);
}

/** 화면에서 본 구조를 템플릿과 위에서부터 맞춘다. 하나라도 어긋나면 틀린 위치를 주지 않고 null */
export function findInTemplate(source: string, levels: VueLevel[]): { line: number; column: number; tag: string } | null {
  let failed = false;
  const root = parse(source, { parseMode: "sfc", comments: true, onError: () => (failed = true) });
  const template = root.children.find((node): node is ElementNode => isElement(node) && isTemplate(node));
  if (failed || !template || levels.length === 0) return null;
  const top = unitsOf(template.children);
  let current: Unit | null = top.length === 1 ? step(top, levels[0]!) : levels[0]!.items?.[0] === "f" ? { kind: "list", units: top } : null;
  for (const level of levels.slice(1)) {
    if (!current) return null;
    if (current.kind === "for") {
      const code = level.items ? level.items[level.index] : level.item;
      current = code === undefined ? null : settle(current.item, code, level.key);
      continue;
    }
    const found: Unit[] = childLists(current, level.slot).flatMap((units) => step(units, level) ?? []);
    const places = new Set(found.map((unit) => (unit.kind === "node" ? unit.node.loc.start.offset : unit)));
    current = places.size === 1 ? found[0]! : null;
  }
  if (current?.kind !== "node") return null;
  const { line, column } = current.node.loc.start;
  return { line, column, tag: current.node.tag };
}

export type ReadSource = (file: string) => Promise<string | null>;
type VueResult = { type: "found"; location: SourceLocation } | { type: "library" } | { type: "failed" };

export async function resolveVue(stack: string, pathMappings: PathMapping[], read: ReadSource): Promise<VueResult> {
  const hop = JSON.parse(stack.slice(VUE_PREFIX.length)) as { file?: string; library?: boolean; levels?: VueLevel[] };
  if (hop.library) return { type: "library" };
  if (!hop.file || !hop.levels) return { type: "failed" };
  const path = toProjectPath(hop.file.replaceAll("\\", "/"), pathMappings);
  if (path.type !== "project") return { type: path.type === "library" ? "library" : "failed" };
  const source = await read(path.file).catch(() => null);
  const at = source === null ? null : findInTemplate(source, hop.levels);
  return at ? { type: "found", location: { file: path.file, line: at.line, column: at.column } } : { type: "failed" };
}
