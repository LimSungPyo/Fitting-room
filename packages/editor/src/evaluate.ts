import { splitTokens } from "./classes";
import { calleeName, isFunction, keyName, unwrap, type Node, type Project, type SourceFile } from "./project";

/** 종류를 고르는 값. 어디를 고쳐야 바뀌는지까지 담는다 */
export type Key =
  | { t: "literal"; value: string; file: SourceFile; node: Node; direct: boolean }
  /** 아직 값이 정해지지 않은 컴포넌트·함수 매개변수 */
  | { t: "param"; fn: Node; prop: string | null; index: number; fallback: string | null }
  /** 호출에서 생략되어 기본값이 쓰인 경우 */
  | { t: "omitted"; value: string | null; call: Node; index: number; prop: string | null; file: SourceFile }
  | { t: "options"; values: string[] }
  | { t: "dynamic" };

export interface StaticItem {
  t: "static";
  text: string;
  file: SourceFile;
  /** StringLiteral 또는 TemplateElement */
  node: Node;
  /** 통째로 문자열 하나로 바꿔도 되는 가장 큰 식 */
  group: Node | null;
  /** 이 문자열을 담은 함수(또는 cva 호출). 쓰는 자리에 직접 있으면 null */
  owner: Node | null;
  /** 문자열을 담은 상수 선언 */
  via: Node | null;
  /** 호출하는 쪽이 넘긴 값이면 true */
  arg: boolean;
}

export interface AxisItem {
  t: "axis";
  label: string;
  file: SourceFile;
  object: Node;
  /** 표를 담은 상수 선언. cva 안의 표면 null */
  decl: Node | null;
  key: Key;
  owner: Node | null;
}

export type Item =
  | StaticItem
  | AxisItem
  | { t: "sep" }
  | { t: "maybe"; tokens: string[]; arg: boolean; owner: Node | null }
  | { t: "compound"; when: Record<string, string[] | null>; tokens: string[] }
  | { t: "pass" }
  | { t: "unknown"; reason: string };

interface Call {
  node: Node;
  args: Node[];
  file: SourceFile;
  env: Env;
  /** 호출한 쪽의 자리 정보 */
  place: Place;
}
type Env = Map<Node, Call>;

interface Place {
  file: SourceFile;
  env: Env;
  owner: Node | null;
  via: Node | null;
  arg: boolean;
  group: Node | null;
  /** 변수를 거쳐 왔으면 그 자리만 고칠 수 없다 */
  indirect: boolean;
  depth: number;
}

const JOINERS = new Set(["cn", "cx", "clsx", "classNames", "classnames", "twMerge", "twJoin"]);
const unknown = (reason: string): Item[] => [{ t: "unknown", reason }];
const SEP: Item = { t: "sep" };

export class Evaluator {
  /** 계산하며 지나간 상수 이름 자리 */
  readonly refs = new Set<Node>();
  /** 계산하며 지나간 함수 호출 */
  readonly calls = new Set<Node>();
  /** 지나간 함수 선언과 cva 선언 */
  readonly through = new Set<Node>();
  /** 종류 값이 지나간 매개변수 */
  readonly keyParams: { label: string; fn: Node; index: number; prop: string | null; file: SourceFile }[] = [];

  constructor(private readonly project: Project) {}

  run(node: Node, file: SourceFile): Item[] {
    const items = this.classes(node, {
      file, env: new Map(), owner: null, via: null, arg: false, group: null, indirect: false, depth: 0,
    });
    return checkGlue(items);
  }

  private classes(raw: Node, at: Place): Item[] {
    if (at.depth > 24) return unknown("클래스 계산이 너무 깊습니다");
    const node = unwrap(raw);
    const next: Place = { ...at, depth: at.depth + 1 };
    if (!next.group && isStaticText(node)) next.group = node;
    switch (node.type) {
      case "StringLiteral":
        return [this.piece(node, node.value, next)];
      case "NullLiteral":
      case "BooleanLiteral":
      case "NumericLiteral":
        return [];
      case "TemplateLiteral":
        return node.quasis.flatMap((quasi: Node, i: number) => [
          this.piece(quasi, quasi.value.cooked ?? quasi.value.raw, next),
          ...(node.expressions[i] ? this.classes(node.expressions[i], next) : []),
        ]);
      case "BinaryExpression":
        return node.operator === "+"
          ? [...this.classes(node.left, next), ...this.classes(node.right, next)]
          : unknown("계산식으로 클래스를 만들고 있습니다");
      case "ArrayExpression":
        return this.join(node.elements, next);
      case "ObjectExpression":
        return node.properties.flatMap((property: Node) => {
          const name = keyName(property);
          return name === null ? unknown("클래스 이름을 변수로 만들고 있습니다") : [SEP, { t: "maybe", tokens: splitTokens(name), arg: at.arg, owner: at.owner }, SEP];
        });
      case "ConditionalExpression":
        return [...this.optional(node.consequent, next), ...this.optional(node.alternate, next)];
      case "LogicalExpression":
        if (node.operator === "&&") return this.optional(node.right, next);
        return [...this.classes(node.left, next), ...this.optional(node.right, next)];
      case "Identifier":
        return this.identifier(node, next);
      case "MemberExpression":
        return this.member(node, next);
      case "CallExpression":
        return this.call(node, next);
      default:
        return unknown("클래스를 만드는 방식을 알 수 없습니다");
    }
  }

  private piece(node: Node, text: string, at: Place): StaticItem {
    return { t: "static", text, file: at.file, node, group: at.group, owner: at.owner, via: at.via, arg: at.arg };
  }

  private join(nodes: (Node | null)[], at: Place): Item[] {
    return nodes.flatMap((node) =>
      !node ? [] : node.type === "SpreadElement" ? unknown("펼친 배열로 클래스를 만들고 있습니다") : [SEP, ...this.classes(node, at), SEP],
    );
  }

  /** 있을 수도 없을 수도 있는 클래스 */
  private optional(node: Node, at: Place): Item[] {
    const items = this.classes(node, at);
    const texts = items.filter((i) => i.t === "static").map((i) => i.text);
    const rest = items.filter((i) => i.t !== "static" && i.t !== "sep");
    if (rest.some((i) => i.t === "axis" || i.t === "compound")) return unknown("조건에 따라 다른 종류를 쓰고 있습니다");
    return [...rest, { t: "maybe", tokens: texts.flatMap(splitTokens), arg: at.arg, owner: at.owner }];
  }

  private identifier(node: Node, at: Place): Item[] {
    if (node.name === "undefined") return [];
    const binding = this.project.lookup(at.file, node.name, node);
    if (binding?.kind === "param") {
      if (binding.rest) return unknown("클래스를 묶음 값에서 꺼내 쓰고 있습니다");
      const call = at.env.get(binding.fn);
      const given = call && argument(call, binding.index, binding.prop);
      if (given === "dynamic") return unknown("넘기는 값을 알 수 없습니다");
      if (given) return this.classes(given, { ...call!.place, arg: true, group: null, depth: at.depth + 1 });
      const fallback = binding.fallback ? this.optional(binding.fallback, at) : [];
      const filled = fallback.filter((i) => i.t !== "maybe" || i.tokens.length > 0);
      return call ? filled : [{ t: "pass" }, ...filled];
    }
    const definition = this.project.define(at.file, node.name, node);
    if (!definition?.constant || isFunction(definition.value)) return unknown(`${node.name}의 값을 알 수 없습니다`);
    this.refs.add(node);
    return this.classes(definition.value, { ...at, file: definition.file, via: definition.decl, group: null, indirect: true });
  }

  private member(node: Node, at: Place): Item[] {
    const object = unwrap(node.object);
    if (object.type === "Identifier") {
      const binding = this.project.lookup(at.file, object.name, object);
      if (binding?.kind === "param" && !node.computed) return at.env.has(binding.fn) ? unknown("넘기는 값을 알 수 없습니다") : [{ t: "pass" }];
      const definition = this.project.define(at.file, object.name, object);
      const table = definition && unwrap(definition.value);
      if (definition?.constant && table?.type === "ObjectExpression") {
        this.refs.add(object);
        const label = node.computed ? labelOf(node.property) : definition.name;
        const key: Key = node.computed
          ? this.key(node.property, at, label)
          : { t: "literal", value: node.property.name, file: at.file, node: node.property, direct: false };
        return [{ t: "axis", label, file: definition.file, object: table, decl: definition.decl, key, owner: at.owner }];
      }
    }
    return unknown("클래스를 담은 표를 찾지 못했습니다");
  }

  private call(node: Node, at: Place): Item[] {
    const callee = node.callee as Node;
    const name = calleeName(node);
    this.calls.add(node);
    if (callee.type === "MemberExpression") {
      if (name === "trim") return this.classes(callee.object, at);
      if (name === "join" && node.arguments[0]?.value === " ") {
        let list = unwrap(callee.object);
        if (list.type === "CallExpression" && calleeName(list) === "filter" && list.arguments[0]?.name === "Boolean") list = unwrap(list.callee.object);
        if (list.type === "ArrayExpression") return this.join(list.elements, at);
      }
      return unknown("클래스를 만드는 방식을 알 수 없습니다");
    }
    if (name && JOINERS.has(name)) return this.join(node.arguments, at);
    const definition = name ? this.project.define(at.file, name, callee) : null;
    if (!definition?.constant) return unknown(`${name ?? "함수"}가 만드는 클래스를 알 수 없습니다`);
    const value = unwrap(definition.value);
    const call: Call = { node, args: node.arguments, file: at.file, env: at.env, place: at };
    if (isFunction(value)) {
      const body = singleReturn(definition.file, value);
      if (!body) return unknown(`${name}가 만드는 클래스를 하나로 정할 수 없습니다`);
      this.through.add(definition.decl);
      return this.classes(body, {
        ...at, file: definition.file, env: new Map(at.env).set(value, call), owner: value, via: null, group: null,
      });
    }
    if (value.type === "CallExpression" && isCva(this.project, definition.file, value)) {
      this.through.add(definition.decl);
      return this.cva(value, call, { ...at, file: definition.file, owner: value, via: null, group: null });
    }
    return unknown(`${name}가 만드는 클래스를 알 수 없습니다`);
  }

  private cva(value: Node, call: Call, at: Place): Item[] {
    const items: Item[] = value.arguments[0] ? [SEP, ...this.classes(value.arguments[0], at), SEP] : [];
    const config = value.arguments[1] && unwrap(value.arguments[1]);
    if (config && config.type !== "ObjectExpression") return unknown("cva 설정을 읽을 수 없습니다");
    const variants = property(config, "variants");
    const defaults = property(config, "defaultVariants");
    if ((variants && variants.type !== "ObjectExpression") || (defaults && defaults.type !== "ObjectExpression")) {
      return unknown("cva 설정을 읽을 수 없습니다");
    }
    for (const axis of (variants?.properties ?? []) as Node[]) {
      const label = axis.type === "ObjectProperty" ? keyName(axis) : null;
      const object = label && unwrap(axis.value);
      if (!label || !object || object.type !== "ObjectExpression") return unknown("cva 종류 목록을 읽을 수 없습니다");
      const fallback = property(defaults, label);
      const key = this.argumentKey(call, 0, label, label, fallback ? literalText(fallback) : null);
      items.push(SEP, { t: "axis", label, file: at.file, object, decl: null, key, owner: at.owner }, SEP);
    }
    const compounds = property(config, "compoundVariants");
    if (compounds && compounds.type !== "ArrayExpression") return unknown("cva 조합 설정을 읽을 수 없습니다");
    for (const element of (compounds?.elements ?? []) as Node[]) {
      if (element?.type !== "ObjectExpression") return unknown("cva 조합 설정을 읽을 수 없습니다");
      const when: Record<string, string[] | null> = {};
      let tokens: string[] = [];
      for (const entry of element.properties as Node[]) {
        const name = entry.type === "ObjectProperty" ? keyName(entry) : null;
        if (!name) return unknown("cva 조합 설정을 읽을 수 없습니다");
        if (name === "class" || name === "className") {
          const parts = this.classes(entry.value, at);
          if (parts.some((p) => p.t !== "static" && p.t !== "sep")) return unknown("cva 조합 설정을 읽을 수 없습니다");
          tokens = parts.flatMap((p) => (p.t === "static" ? splitTokens(p.text) : []));
        } else {
          const value = unwrap(entry.value);
          const values = (value.type === "ArrayExpression" ? value.elements : [value]).map((v: Node) => literalText(unwrap(v)));
          when[name] = values.includes(null) ? null : values;
        }
      }
      items.push({ t: "compound", when, tokens });
    }
    for (const name of ["class", "className"]) {
      const extra = argument(call, 0, name);
      if (extra === "dynamic") {
        // cva(props)처럼 통째로 넘기면 className도 함께 들어온다
        items.push({ t: "pass" });
        break;
      }
      if (extra) items.push(SEP, ...this.classes(extra, { ...call.place, arg: true, group: null, depth: at.depth + 1 }), SEP);
    }
    return items;
  }

  key(raw: Node, at: Place, label: string): Key {
    const node = unwrap(raw);
    const text = literalText(node);
    if (text !== null) return { t: "literal", value: text, file: at.file, node, direct: !at.indirect };
    if (node.type === "ConditionalExpression") {
      const values = [node.consequent, node.alternate].map((n) => literalText(unwrap(n)));
      return values.includes(null) ? { t: "dynamic" } : { t: "options", values: values as string[] };
    }
    if (node.type === "LogicalExpression" && node.operator !== "&&") {
      const left = this.key(node.left, at, label);
      const fallback = literalText(unwrap(node.right));
      return left.t === "param" ? { ...left, fallback: left.fallback ?? fallback } : left.t === "omitted" ? { ...left, value: left.value ?? fallback } : { t: "dynamic" };
    }
    if (node.type === "Identifier") {
      const binding = this.project.lookup(at.file, node.name, node);
      if (binding?.kind === "param" && !binding.rest) {
        const fallback = binding.fallback ? literalText(unwrap(binding.fallback)) : null;
        if (binding.fallback && fallback === null) return { t: "dynamic" };
        this.keyParams.push({ label, fn: binding.fn, index: binding.index, prop: binding.prop, file: at.file });
        const call = at.env.get(binding.fn);
        if (!call) return { t: "param", fn: binding.fn, prop: binding.prop, index: binding.index, fallback };
        return this.argumentKey(call, binding.index, binding.prop, label, fallback);
      }
      const definition = this.project.define(at.file, node.name, node);
      if (definition?.constant && !isFunction(definition.value) && at.depth < 24) {
        return this.key(definition.value, { ...at, file: definition.file, indirect: true, depth: at.depth + 1 }, label);
      }
    }
    if (node.type === "MemberExpression" && !node.computed && node.object.type === "Identifier") {
      const binding = this.project.lookup(at.file, node.object.name, node.object);
      if (binding?.kind === "param" && binding.prop === null) {
        this.keyParams.push({ label, fn: binding.fn, index: binding.index, prop: node.property.name, file: at.file });
        const call = at.env.get(binding.fn);
        if (!call) return { t: "param", fn: binding.fn, prop: node.property.name, index: binding.index, fallback: null };
        return this.argumentKey(call, binding.index, node.property.name, label, null);
      }
    }
    return { t: "dynamic" };
  }

  /** 함수에 넘긴 값에서 종류를 읽는다. 넘기지 않았으면 기본값과 넣을 자리를 기억한다 */
  private argumentKey(call: Call, index: number, prop: string | null, label: string, fallback: string | null): Key {
    const whole = call.args[index] && unwrap(call.args[index]);
    if (prop && whole?.type === "Identifier") {
      const binding = this.project.lookup(call.file, whole.name, whole);
      if (binding?.kind === "param" && binding.prop === null && !call.env.has(binding.fn)) {
        this.keyParams.push({ label, fn: binding.fn, index: binding.index, prop, file: call.file });
        return { t: "param", fn: binding.fn, prop, index: binding.index, fallback };
      }
    }
    const given = argument(call, index, prop);
    if (given === "dynamic") return { t: "dynamic" };
    if (!given) return { t: "omitted", value: fallback, call: call.node, index, prop, file: call.file };
    const key = this.key(given, { ...call.place, depth: call.place.depth + 1 }, label);
    if (key.t === "param") return { ...key, fallback: key.fallback ?? fallback };
    if (key.t === "omitted") return { ...key, value: key.value ?? fallback };
    return key;
  }
}

function labelOf(raw: Node): string {
  const node = unwrap(raw);
  if (node.type === "Identifier") return node.name;
  if (node.type === "MemberExpression" && !node.computed) return node.property.name;
  if (node.type === "LogicalExpression") return labelOf(node.left);
  return "";
}

export function literalText(node: Node): string | null {
  if (node.type === "StringLiteral") return node.value;
  if (node.type === "TemplateLiteral" && node.expressions.length === 0) return node.quasis[0].value.cooked;
  if (node.type === "BooleanLiteral" || node.type === "NumericLiteral") return String(node.value);
  return null;
}

/** 문자열과 +, 식 없는 템플릿만으로 이루어졌는지 */
function isStaticText(node: Node): boolean {
  if (node.type === "StringLiteral") return true;
  if (node.type === "TemplateLiteral") return node.expressions.length === 0;
  return node.type === "BinaryExpression" && node.operator === "+" && isStaticText(node.left) && isStaticText(node.right);
}

export function property(object: Node | null | undefined, name: string): Node | null {
  const found = (object?.properties as Node[] | undefined)?.find((p) => p.type === "ObjectProperty" && keyName(p) === name);
  return found ? unwrap(found.value) : null;
}

function argument(call: Call, index: number, prop: string | null): Node | "dynamic" | null {
  if (call.args.slice(0, index + 1).some((a) => a.type === "SpreadElement")) return "dynamic";
  const raw = call.args[index];
  if (!raw || (raw.type === "Identifier" && raw.name === "undefined")) return null;
  if (prop === null) return raw;
  const object = unwrap(raw);
  if (object.type !== "ObjectExpression") return "dynamic";
  const position = object.properties.findLastIndex((p: Node) => p.type === "ObjectProperty" && keyName(p) === prop);
  // 뒤에 펼친 객체가 있으면 그쪽 값이 이긴다
  if (object.properties.slice(position + 1).some((p: Node) => p.type === "SpreadElement")) return "dynamic";
  return position < 0 ? null : object.properties[position].value;
}

function singleReturn(file: SourceFile, fn: Node): Node | null {
  if (fn.body.type !== "BlockStatement") return fn.body;
  const returns = (file.byType.get("ReturnStatement") ?? []).filter((r) => enclosingFunction(file, r) === fn);
  return returns.length === 1 ? (returns[0]!.argument ?? null) : null;
}

export function enclosingFunction(file: SourceFile, node: Node): Node | null {
  for (let at = file.parents.get(node); at; at = file.parents.get(at)) {
    if (isFunction(at) || /Method$/.test(at.type)) return at;
  }
  return null;
}

function isCva(project: Project, file: SourceFile, call: Node): boolean {
  if (call.callee.type !== "Identifier") return false;
  const binding = project.lookup(file, call.callee.name, call.callee);
  return binding?.kind === "import" && binding.source === "class-variance-authority" && binding.imported === "cva";
}

/** `bg-${color}`처럼 조각이 공백 없이 붙어 하나의 클래스가 되는 경우를 걸러 낸다 */
function checkGlue(items: Item[]): Item[] {
  const solid = items.filter((i) => !(i.t === "static" && i.text === "") && !(i.t === "maybe" && i.tokens.length === 0) && i.t !== "compound");
  for (let i = 1; i < solid.length; i++) {
    const [a, b] = [solid[i - 1]!, solid[i]!];
    if ([a, b].some((x) => x.t === "sep" || x.t === "unknown")) continue;
    // 한 조건식의 두 갈래와 매개변수의 기본값은 이웃한 항목으로 펼쳐질 뿐 이어 붙는 것이 아니다
    if (b.t === "maybe" && (a.t === "maybe" || a.t === "pass")) continue;
    if ((a.t === "static" && /\s$/.test(a.text)) || (b.t === "static" && /^\s/.test(b.text))) continue;
    return [...items, { t: "unknown", reason: "클래스 이름을 조각으로 이어 붙이고 있습니다" }];
  }
  return items;
}
