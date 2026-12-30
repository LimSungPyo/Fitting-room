import type { PickedElement, SourceLocation } from "@fitting-room/contract";
import { roleOf, sameSet, splitTokens } from "./classes";
import { Refusal } from "./errors";
import { enclosingFunction, Evaluator, literalText, type AxisItem, type Item, type Key, type StaticItem } from "./evaluate";
import { keyName, unwrap, type Node, type Project, type SourceFile } from "./project";

export interface Element {
  file: SourceFile;
  /** JSXOpeningElement */
  node: Node;
}

export interface Entry {
  name: string;
  tokens: string[];
  pieces: StaticItem[];
}

/** 종류를 바꾸려면 코드의 어디를 고쳐야 하는지 */
export type KeyEdit =
  | { kind: "replace"; node: Node }
  | { kind: "attribute"; prop: string }
  | { kind: "argument"; key: Extract<Key, { t: "omitted" }> };

export interface Usage {
  file: SourceFile;
  /** JSXOpeningElement 또는 CallExpression */
  node: Node;
  /** 가능한 종류. 알 수 없으면 null */
  variants: string[] | null;
  edit: KeyEdit | null;
  /** 이 자리에서 덧붙인 클래스 */
  extras: Item[];
}

export interface Shared {
  mode: "shared";
  name: string;
  definition: Element;
  base: StaticItem[];
  axis: AxisItem | null;
  entries: Entry[];
  /** 종류와 무관하게 함께 붙을 수 있는 클래스(size 축, 조건부 클래스 등) */
  others: string[];
  compounds: Extract<Item, { t: "compound" }>[];
  keyParams: Evaluator["keyParams"];
  usages: Usage[];
  usage: Usage | null;
  /** 어떤 범위도 고칠 수 없는 이유 */
  problem: string | null;
  /** BASE를 바꾸면 다른 곳까지 달라지는 이유 */
  baseLocked: string | null;
}

export interface Raw {
  mode: "raw";
  element: Element;
  pieces: StaticItem[];
  /** className이 똑같은 다른 버튼까지. 첫 번째가 고른 요소다 */
  twins: { element: Element; pieces: StaticItem[] }[];
  problem: string | null;
}

export type Selection = Shared | Raw;

const PLAIN_SOURCES = /^(next\/link|react-router(-dom)?|@remix-run\/react|@tanstack\/react-router|framer-motion|motion\/react)$/;

interface Evaluation {
  element: Element;
  items: Item[];
  ev: Evaluator;
}

export function locate(file: SourceFile, node: Node): SourceLocation {
  return { file: file.path, line: node.loc.start.line, column: node.loc.start.column + 1 };
}

export function attribute(element: Node, name: string): Node | null {
  return (element.attributes as Node[]).findLast((a) => a.type === "JSXAttribute" && a.name.name === name) ?? null;
}

const elementsOf = (file: SourceFile): Node[] => file.byType.get("JSXOpeningElement") ?? [];

function findElement(file: SourceFile, at: SourceLocation): Node | null {
  const line = elementsOf(file).filter((e) => e.loc.start.line === at.line);
  const exact = line.find((e) => e.loc.start.column + 1 === at.column);
  return exact ?? (line.length === 1 ? line[0]! : null);
}

function evaluate(project: Project, element: Element): Evaluation {
  const ev = new Evaluator(project);
  const value = attribute(element.node, "className")?.value;
  return { element, items: value ? ev.run(value, element.file) : [], ev };
}

const VARIANT_LABELS = [/^variant$/i, /variant/i, /^(kind|intent|appearance)$/i, /^(tone|color|theme|look|style|type)$/i];

function variantAxis(items: Item[]): AxisItem | null {
  const axes = items.filter((i) => i.t === "axis");
  for (const pattern of VARIANT_LABELS) {
    const found = axes.find((a) => pattern.test(a.label));
    if (found) return found;
  }
  const only = axes.length === 1 ? axes[0]! : null;
  return only && !/size|shape|width|radius|align|loading|disabled/i.test(only.label) ? only : null;
}

const hasTokens = (item: StaticItem) => splitTokens(item.text).length > 0;

function split(items: Item[]): { axis: AxisItem | null; base: StaticItem[]; outer: Item[] } {
  const axis = variantAxis(items);
  const own = items.filter((i): i is StaticItem => i.t === "static" && !i.arg && hasTokens(i));
  const shared = axis ? own.filter((i) => i.owner === axis.owner) : own.filter((i) => i.owner || i.via);
  const base = axis || shared.length > 0 ? shared : own;
  return { axis, base, outer: items.filter((i) => i.t !== "sep" && i !== axis && !base.includes(i as StaticItem)) };
}

function readEntries(project: Project, axis: AxisItem): { entries: Entry[]; problem: string | null } {
  const entries: Entry[] = [];
  for (const property of axis.object.properties as Node[]) {
    const name = property.type === "ObjectProperty" ? keyName(property) : null;
    if (name === null) return { entries, problem: "종류 목록에 펼친 값이나 계산한 이름이 있어 안전하게 바꿀 수 없습니다." };
    const items = new Evaluator(project).run(property.value, axis.file).filter((i) => i.t !== "sep");
    const pieces = items.filter((i) => i.t === "static");
    if (pieces.length !== items.length || pieces.length === 0 || pieces.some((p) => p.via)) {
      return { entries, problem: `${name} 종류의 클래스가 문자열로 적혀 있지 않아 안전하게 바꿀 수 없습니다.` };
    }
    entries.push({ name, pieces, tokens: pieces.flatMap((p) => splitTokens(p.text)) });
  }
  return { entries, problem: null };
}

/** 함수의 이름과 선언 위치 */
function declarationOf(file: SourceFile, fn: Node): { name: string; node: Node } {
  if (fn.id?.name) return { name: fn.id.name, node: fn };
  for (let at = file.parents.get(fn); at; at = file.parents.get(at)) {
    if (at.type === "VariableDeclarator") return { name: at.id.name ?? "이름 없음", node: at };
    if (/Statement$|^Program$/.test(at.type)) break;
  }
  return { name: "이름 없음", node: fn };
}

function parentElement(element: Element): Node | null {
  const own = element.file.parents.get(element.node);
  const parent = own && element.file.parents.get(own);
  return parent?.type === "JSXElement" ? parent.openingElement : null;
}

export class Selector {
  private readonly evaluated = new Map<Node, Evaluation>();
  private readonly functions = new Map<Node, Node | null>();

  constructor(private readonly project: Project) {}

  private evaluation(element: Element): Evaluation {
    let found = this.evaluated.get(element.node);
    if (!found) this.evaluated.set(element.node, (found = evaluate(this.project, element)));
    return found;
  }

  /** JSX 요소가 가리키는 프로젝트 안 컴포넌트 함수 */
  private componentOf(element: Element): Node | null {
    let fn = this.functions.get(element.node);
    if (fn === undefined) {
      fn = this.project.functionOf(this.project.defineJsx(element.file, element.node.name))?.fn ?? null;
      this.functions.set(element.node, fn);
    }
    return fn;
  }

  private *elements(): Generator<Element> {
    for (const file of this.project.all()) for (const node of elementsOf(file)) yield { file, node };
  }

  select(picked: Pick<PickedElement, "chain">): Selection {
    const chain: Element[] = [];
    for (const { location } of picked.chain) {
      const file = location && this.project.file(location.file);
      if (!file) continue;
      const node = findElement(file, location);
      if (node) chain.push({ file, node });
      else if (chain.length === 0) throw new Refusal("화면에서 고른 요소를 코드에서 찾지 못했습니다. 화면을 새로 고친 뒤 다시 골라 주세요.");
    }
    if (chain.length === 0) throw new Refusal("이 요소를 만든 코드가 프로젝트 안에 없습니다.");

    let index = 0;
    let element = chain[0]!;
    const parent = parentElement(element);
    if (!attribute(element.node, "className") && parent && attribute(parent, "asChild")) element = { file: element.file, node: parent };

    const fn = this.componentOf(element);
    if (fn) return this.fromComponent(element, fn);

    // 받은 className을 그대로 넘기기만 하는 요소라면 모양은 한 단계 바깥에서 정해진다
    while (index + 1 < chain.length) {
      const { items } = this.evaluation(element);
      const passes = items.some((i) => i.t === "pass") || element.node.attributes.some((a: Node) => a.type === "JSXSpreadAttribute");
      const plain = items.every((i) => i.t === "pass" || i.t === "sep" || (i.t === "static" && splitTokens(i.text).every((t) => roleOf(t) === "layout")));
      if (!passes || !plain) break;
      element = chain[++index]!;
    }
    return this.fromHost(element, chain.slice(index + 1));
  }

  /** 화면 요소가 외부 패키지 안에서 만들어져 컴포넌트를 쓴 자리만 아는 경우 */
  private fromComponent(usage: Element, fn: Node): Selection {
    const inner = [...this.elements()].filter((e) => {
      for (let at = enclosingFunction(e.file, e.node); at; at = enclosingFunction(e.file, at)) if (at === fn) return true;
      return false;
    });
    const host =
      inner.find((e) => {
        const key = variantAxis(this.evaluation(e).items)?.key;
        return key?.t === "param" && key.fn === fn;
      }) ?? inner.find((e) => this.evaluation(e).items.some((i) => i.t === "pass"));
    if (!host) throw new Refusal("이 컴포넌트가 클래스를 정하는 곳을 찾지 못했습니다.");
    return this.fromHost(host, [usage]);
  }

  private fromHost(host: Element, outer: Element[]): Selection {
    const { items } = this.evaluation(host);
    const { axis, base } = split(items);
    if (axis) return this.shared(host, outer);
    if (base.some((i) => i.owner || i.via) || this.isWrapper(host, items)) return this.shared(host, outer);
    if (!this.isPlainTag(host)) throw new Refusal("외부 패키지의 컴포넌트라 원래 모양을 알 수 없어 안전하게 바꿀 수 없습니다.");
    return this.raw(host, items, base);
  }

  /** 스스로 모양을 갖지 않고 className을 그대로 태그에 넘기는 요소인지 */
  private isPlainTag({ file, node }: Element): boolean {
    const name = node.name as Node;
    if (name.type === "JSXIdentifier" && /^[a-z]/.test(name.name)) return true;
    const root = name.type === "JSXMemberExpression" ? name.object : name;
    const binding = root.type === "JSXIdentifier" ? this.project.lookup(file, root.name, name) : null;
    return binding?.kind === "import" && PLAIN_SOURCES.test(binding.source);
  }

  /** 여러 곳에서 함께 쓰는 컴포넌트의 몸통인지 */
  private isWrapper(host: Element, items: Item[]): boolean {
    if (items.some((i) => i.t === "pass")) return true;
    const fn = enclosingFunction(host.file, host.node);
    const own = host.file.parents.get(host.node)!;
    let parent = host.file.parents.get(own);
    while (parent?.type === "ParenthesizedExpression") parent = host.file.parents.get(parent);
    const root = parent === fn || (parent?.type === "ReturnStatement" && enclosingFunction(host.file, parent) === fn);
    if (!fn || !root) return false;
    const passes =
      host.node.attributes.some((a: Node) => a.type === "JSXSpreadAttribute") ||
      own.children.some((c: Node) => {
        const value = c.type === "JSXExpressionContainer" ? c.expression : null;
        return value?.name === "children" || value?.property?.name === "children";
      });
    return passes || this.componentUsages(fn).length >= 2;
  }

  private componentUsages(fn: Node): Element[] {
    return [...this.elements()].filter((e) => this.componentOf(e) === fn);
  }

  private shared(host: Element, outer: Element[]): Shared {
    const { items } = this.evaluation(host);
    const { axis, base } = split(items);
    const entries = axis ? readEntries(this.project, axis) : { entries: [], problem: null };
    let problem = entries.problem;
    let baseLocked: string | null = null;

    const related: Evaluation[] = [];
    for (const element of this.elements()) {
      if (!attribute(element.node, "className")) continue;
      const evaluation = this.evaluation(element);
      const hit = element.node === host.node || (axis
        ? evaluation.items.some((i) => i.t === "axis" && i.object === axis.object)
        : evaluation.items.some((i) => i.t === "static" && base.some((b) => b.node === i.node)));
      if (hit) related.push(evaluation);
    }

    const others: string[] = [];
    const compounds: Shared["compounds"] = [];
    const keyParams: Shared["keyParams"] = [];
    const carriers = new Set<Node>();
    const allowed = new Set<Node>();
    const through = new Set<Node>();
    const visited = new Set<Node>();
    const usages: Usage[] = [];

    for (const { element, items: found, ev } of related) {
      const parts = split(found);
      const sameBase = parts.axis?.object === axis?.object && sameNodes(parts.base, base);
      if (sameBase) for (const ref of ev.refs) allowed.add(ref);
      else baseLocked = "공용 클래스를 서로 다르게 조합해 쓰는 곳이 있어 안전하게 나눌 수 없습니다.";
      for (const call of ev.calls) visited.add(call);
      for (const fn of ev.through) through.add(fn);
      keyParams.push(...ev.keyParams.filter((p) => !axis || p.label === axis.label));

      const carrier = parts.axis
        ? parts.axis.key.t === "param" ? parts.axis.key.fn : null
        : this.isWrapper(element, found) ? enclosingFunction(element.file, element.node) : null;
      // 매개변수로 종류를 받는 몸통은 쓰는 자리가 아니라 정의다
      if (carrier) carriers.add(carrier);
      else usages.push(this.directUsage(element, parts.axis, parts.outer));

      for (const item of parts.outer) {
        if (item.t === "unknown" && (carrier || element.node === host.node)) problem ??= `${item.reason}. 안전하게 바꿀 수 없습니다.`;
        if (item.t === "axis") {
          const other = readEntries(this.project, item);
          problem ??= other.problem;
          if (axis && item.label === axis.label) problem ??= "종류별 모양이 여러 표에 나뉘어 있어 안전하게 바꿀 수 없습니다.";
          others.push(...other.entries.flatMap((e) => e.tokens));
        }
        if (item.t === "compound") {
          if (!compounds.some((c) => sameSet(c.tokens, item.tokens) && JSON.stringify(c.when) === JSON.stringify(item.when))) compounds.push(item);
          if (!axis || !(axis.label in item.when)) others.push(...item.tokens);
        }
        if (item.t === "maybe" && !item.arg && carrier) others.push(...item.tokens);
        if (item.t === "static" && !item.arg && carrier) {
          const tokens = splitTokens(item.text);
          if (tokens.some((t) => roleOf(t) !== "layout")) problem ??= "컴포넌트 안에서 모양 클래스를 따로 덧붙이고 있어 안전하게 바꿀 수 없습니다.";
          others.push(...tokens);
        }
      }
    }

    for (const fn of carriers) {
      const prop = this.carrierProp(related, axis, fn);
      for (const element of this.componentUsages(fn)) usages.push(this.componentUsage(element, prop));
    }
    usages.push(...this.looseCalls(axis, base, through, visited, allowed));
    usages.sort((a, b) => (a.file.path < b.file.path ? -1 : a.file.path > b.file.path ? 1 : a.node.start - b.node.start));

    const declarations = [axis?.decl, ...base.map((b) => b.via)].filter((d): d is Node => !!d);
    if (!baseLocked && this.hasForeignRef(new Set(declarations), allowed)) {
      baseLocked = "공용 클래스 문자열을 다른 곳에서도 쓰고 있어 안전하게 바꿀 수 없습니다.";
    }

    const hostKey = axis?.key;
    const hostFn = hostKey?.t === "param" ? hostKey.fn : axis ? null : enclosingFunction(host.file, host.node);
    const isCarrier = !!hostFn && carriers.has(hostFn);
    const usageElement = isCarrier ? outer.find((e) => this.componentOf(e) === hostFn) : host;
    const owner = isCarrier ? hostFn : (axis?.owner ?? base.find((b) => b.owner)?.owner ?? null);
    const ownerFile = isCarrier ? host.file : (axis?.file ?? base[0]?.file ?? host.file);
    const declaration = owner ? declarationOf(ownerFile, owner) : null;
    const via = base.find((b) => b.via)?.via;
    return {
      mode: "shared",
      name: declaration?.name ?? via?.id?.name ?? host.node.name.name ?? "이름 없음",
      definition: { file: ownerFile, node: declaration?.node ?? via ?? host.node },
      base,
      axis,
      entries: entries.entries,
      others,
      compounds,
      keyParams,
      usages,
      usage: usages.find((u) => u.node === usageElement?.node) ?? null,
      problem,
      baseLocked,
    };
  }

  private carrierProp(related: Evaluation[], axis: AxisItem | null, fn: Node): { prop: string; fallback: string | null } | null {
    for (const { items } of related) {
      const key = items.find((i): i is AxisItem => i.t === "axis" && i.object === axis?.object)?.key;
      if (key?.t === "param" && key.fn === fn && key.prop) return { prop: key.prop, fallback: key.fallback };
    }
    return null;
  }

  private componentUsage(element: Element, target: { prop: string; fallback: string | null } | null): Usage {
    const { file, node } = element;
    const extras = this.evaluation(element).items;
    const base: Usage = { file, node, variants: null, edit: null, extras };
    if (!target) return base;
    const attributes = node.attributes as Node[];
    const position = attributes.findLastIndex((a) => a.type === "JSXAttribute" && a.name.name === target.prop);
    // 뒤에 펼친 props가 종류를 덮어쓸 수 있다
    if (attributes.slice(position + 1).some((a) => a.type === "JSXSpreadAttribute")) return base;
    if (position < 0) return { ...base, variants: target.fallback === null ? null : [target.fallback], edit: { kind: "attribute", prop: target.prop } };
    const value = attributes[position]!.value as Node | null;
    if (!value) return base;
    const literal = literalText(unwrap(value));
    if (literal !== null) return { ...base, variants: [literal], edit: { kind: "replace", node: value } };
    const key = new Evaluator(this.project).key(value, topLevel(file), "");
    return { ...base, variants: variantsOf(key) };
  }

  private directUsage(element: Element, axis: AxisItem | null, outer: Item[]): Usage {
    // 함수가 스스로 붙이는 클래스(size 축 등)는 이 자리에서 덧붙인 것이 아니다
    const extras = outer.filter((i) => i.t !== "compound" && !((i.t === "axis" || (i.t === "maybe" && !i.arg)) && i.owner));
    return { file: element.file, node: element.node, variants: axis && variantsOf(axis.key), edit: axis && keyEdit(axis.key, element), extras };
  }

  /** className 속성이 아닌 곳에서 클래스 함수를 부르는 자리 */
  private looseCalls(axis: AxisItem | null, base: StaticItem[], through: Set<Node>, visited: Set<Node>, allowed: Set<Node>): Usage[] {
    if (through.size === 0) return [];
    const usages: Usage[] = [];
    for (const file of this.project.all()) {
      for (const call of file.byType.get("CallExpression") ?? []) {
        if (visited.has(call) || call.callee.type !== "Identifier") continue;
        const definition = this.project.define(file, call.callee.name, call.callee);
        if (!definition || !through.has(definition.decl)) continue;
        const ev = new Evaluator(this.project);
        const parts = split(ev.run(call, file));
        if (parts.axis?.object !== axis?.object || !sameNodes(parts.base, base)) continue;
        for (const ref of ev.refs) allowed.add(ref);
        if (parts.axis?.key.t === "param") continue;
        usages.push(this.directUsage({ file, node: call }, parts.axis, parts.outer));
      }
    }
    return usages;
  }

  private hasForeignRef(declarations: Set<Node>, allowed: Set<Node>): boolean {
    const names = new Set([...declarations].map((d) => d.id.name));
    for (const file of this.project.all()) {
      const local = new Set(names);
      for (const statement of file.byType.get("ImportDeclaration") ?? []) {
        for (const specifier of statement.specifiers as Node[]) if (names.has(specifier.imported?.name)) local.add(specifier.local.name);
      }
      for (const node of file.byType.get("Identifier") ?? []) {
        if (!local.has(node.name) || allowed.has(node)) continue;
        const parent = file.parents.get(node)!;
        if (/^(TSTypeQuery|Import\w*Specifier|ExportSpecifier)$/.test(parent.type) || declarations.has(parent)) continue;
        if (/^(MemberExpression|ObjectProperty)$/.test(parent.type) && !parent.computed && (parent.property ?? parent.key) === node && !parent.shorthand) continue;
        const definition = this.project.define(file, node.name, node);
        if (definition && declarations.has(definition.decl)) return true;
      }
    }
    return false;
  }

  private raw(element: Element, items: Item[], pieces: StaticItem[]): Raw {
    const problem = rawProblem(element, items);
    const text = rawText(element.node);
    const twins: Raw["twins"] = [{ element, pieces }];
    if (!problem) {
      for (const other of this.elements()) {
        if (other.node === element.node || !sameTag(other.node.name, element.node.name) || rawText(other.node) !== text) continue;
        const evaluation = this.evaluation(other);
        if (rawProblem(other, evaluation.items)) continue;
        twins.push({ element: other, pieces: split(evaluation.items).base });
      }
    }
    return { mode: "raw", element, pieces, twins, problem };
  }
}

const sameNodes = (a: StaticItem[], b: StaticItem[]) => sameSet2(new Set(a.map((i) => i.node)), new Set(b.map((i) => i.node)));
const sameSet2 = (a: Set<Node>, b: Set<Node>) => a.size === b.size && [...a].every((n) => b.has(n));
const sameTag = (a: Node, b: Node) => a.type === "JSXIdentifier" && b.type === "JSXIdentifier" && a.name === b.name;

function topLevel(file: SourceFile) {
  return { file, env: new Map(), owner: null, via: null, arg: false, group: null, indirect: false, depth: 0 };
}

function variantsOf(key: Key): string[] | null {
  if (key.t === "literal") return [key.value];
  if (key.t === "options") return key.values;
  if (key.t === "omitted") return key.value === null ? null : [key.value];
  return null;
}

function keyEdit(key: Key, element: Element): KeyEdit | null {
  const within = (file: SourceFile, node: Node) => file === element.file && node.start >= element.node.start && node.end <= element.node.end;
  if (key.t === "literal") return key.direct && within(key.file, key.node) ? { kind: "replace", node: key.node } : null;
  if (key.t === "omitted") return within(key.file, key.call) ? { kind: "argument", key } : null;
  return null;
}

function rawText(element: Node): string | null {
  const value = attribute(element, "className")?.value;
  return value ? literalText(unwrap(value)) : "";
}

function rawProblem(element: Element, items: Item[]): string | null {
  const attributes = element.node.attributes as Node[];
  const position = attributes.findLastIndex((a) => a.type === "JSXAttribute" && a.name.name === "className");
  if (attributes.slice(position + 1).some((a) => a.type === "JSXSpreadAttribute")) {
    return "펼친 props가 className을 덮어쓸 수 있어 안전하게 바꿀 수 없습니다.";
  }
  const odd = items.find((i) => i.t === "unknown");
  if (odd?.t === "unknown") return `${odd.reason}. 안전하게 바꿀 수 없습니다.`;
  if (items.some((i) => i.t !== "static" && i.t !== "sep")) return "className이 조건에 따라 달라져 안전하게 바꿀 수 없습니다.";
  if (rawText(element.node) === null && new Set(items.map((i) => (i.t === "static" ? i.group : null)).filter(Boolean)).size !== 1) {
    return "className이 문자열 하나로 적혀 있지 않아 안전하게 바꿀 수 없습니다.";
  }
  return null;
}
