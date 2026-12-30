import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { parse } from "@babel/parser";
import { createPathsMatcher, getTsconfig } from "get-tsconfig";
import { Refusal } from "./errors";
import { scriptOnly } from "./sfc";

/** Babel 노드. 필요한 필드만 그때그때 읽으므로 느슨하게 둔다 */
export type Node = { type: string; start: number; end: number } & Record<string, any>;

export interface SourceFile {
  /** projectDir 기준 상대 경로. 구분자는 항상 / */
  path: string;
  text: string;
  program: Node;
  parents: Map<Node, Node>;
  byType: Map<string, Node[]>;
}

/** 이름이 최종적으로 가리키는 최상위 선언 */
export interface Definition {
  file: SourceFile;
  name: string;
  /** 선언 노드. 같은 선언인지 견줄 때 쓴다 */
  decl: Node;
  /** 함수, 초기값 식, 또는 타입 선언 */
  value: Node;
  constant: boolean;
}

export type Binding =
  | { kind: "param"; fn: Node; index: number; prop: string | null; rest: boolean; fallback: Node | null }
  | { kind: "local"; value: Node; decl: Node; constant: boolean }
  | { kind: "import"; source: string; imported: string }
  | { kind: "opaque" };

const EXTENSIONS = [".tsx", ".ts", ".jsx", ".js", ".mts", ".mjs"];
const SKIP_DIRS = new Set(["node_modules", "dist", "build", "out", "coverage"]);

export function parseSource(filePath: string, text: string): SourceFile {
  const plugins = /\.(ts|mts)$/.test(filePath) ? ["typescript", "decorators"] : ["typescript", "jsx", "decorators"];
  const ast = parse(text, { sourceType: "module", plugins: plugins as never });
  const program = ast.program as unknown as Node;
  const parents = new Map<Node, Node>();
  const byType = new Map<string, Node[]>();
  const visit = (node: Node) => {
    const list = byType.get(node.type);
    if (list) list.push(node);
    else byType.set(node.type, [node]);
    for (const key in node) {
      if (key === "loc" || key === "extra" || key.endsWith("Comments")) continue;
      const child = node[key];
      for (const item of Array.isArray(child) ? child : [child]) {
        if (item && typeof item === "object" && typeof item.type === "string") {
          parents.set(item, node);
          visit(item);
        }
      }
    }
  };
  visit(program);
  return { path: filePath, text, program, parents, byType };
}

export type ParseCache = Map<string, SourceFile>;

export function isFunction(node: Node | null | undefined): boolean {
  return !!node && /^(FunctionDeclaration|FunctionExpression|ArrowFunctionExpression)$/.test(node.type);
}

/** 값에 영향이 없는 껍데기(as const, satisfies, Object.freeze 등)를 벗긴다 */
export function unwrap(node: Node): Node {
  let current = node;
  for (;;) {
    if (/^(TSAsExpression|TSSatisfiesExpression|TSNonNullExpression|TSTypeAssertion|ParenthesizedExpression|JSXExpressionContainer)$/.test(current.type)) {
      current = current.expression;
    } else if (
      current.type === "CallExpression" &&
      current.callee.type === "MemberExpression" &&
      current.callee.object.name === "Object" &&
      current.callee.property.name === "freeze" &&
      current.arguments.length === 1
    ) {
      current = current.arguments[0];
    } else return current;
  }
}

export const typeArgs = (node: Node): Node[] => (node.typeArguments ?? node.typeParameters)?.params ?? [];

function keyName(property: Node): string | null {
  if (property.computed) return null;
  return property.key?.name ?? (property.key?.value === undefined ? null : String(property.key.value));
}
export { keyName };

/** 프로젝트 파일을 읽고 이름을 따라간다. 한 번의 작업 동안만 쓴다 */
export class Project {
  readonly root: string;
  private readonly files = new Map<string, SourceFile | null>();
  private list: string[] | null = null;
  private readonly matchers = new Map<string, ((specifier: string) => string[]) | null>();

  constructor(
    dir: string,
    private readonly cache: ParseCache,
    private readonly overlay: Map<string, string> = new Map(),
  ) {
    try {
      this.root = realpathSync(dir);
    } catch {
      throw new Refusal(`프로젝트 폴더를 찾을 수 없습니다: ${dir}`);
    }
  }

  withOverlay(overlay: Map<string, string>): Project {
    return new Project(this.root, this.cache, overlay);
  }

  /** 실제 위치가 프로젝트 안이고 node_modules가 아닐 때만 상대 경로를 준다 */
  inside(file: string): string | null {
    let real: string;
    try {
      real = realpathSync(path.resolve(this.root, file));
      if (!statSync(real).isFile()) return null;
    } catch {
      return null;
    }
    const relative = path.relative(this.root, real);
    if (relative.startsWith("..") || path.isAbsolute(relative)) return null;
    const segments = relative.split(path.sep);
    return segments.includes("node_modules") ? null : segments.join("/");
  }

  /** 새 파일을 만들어도 되는, 프로젝트 안의 폴더에 있는 이름인지 */
  isPlace(file: string): boolean {
    try {
      const dir = path.relative(this.root, realpathSync(path.dirname(path.resolve(this.root, file))));
      return !dir.startsWith("..") && !path.isAbsolute(dir) && !dir.split(path.sep).includes("node_modules");
    } catch {
      return false;
    }
  }

  file(file: string): SourceFile | null {
    const relative = this.inside(file);
    if (!relative || ![...EXTENSIONS, ".vue"].includes(path.extname(relative))) return null;
    const known = this.files.get(relative);
    if (known !== undefined) return known;
    let parsed: SourceFile | null = null;
    const replaced = this.overlay.get(relative);
    const text = replaced ?? readFileSync(path.join(this.root, relative), "utf8");
    const cached = this.cache.get(relative);
    if (cached?.text === text) parsed = cached;
    else {
      try {
        parsed = relative.endsWith(".vue") ? { ...parseSource(`${relative}.ts`, scriptOnly(text)), path: relative, text } : parseSource(relative, text);
        if (replaced === undefined) this.cache.set(relative, parsed);
      } catch {
        parsed = null;
      }
    }
    this.files.set(relative, parsed);
    return parsed;
  }

  /** 스타일 파일처럼 코드가 아닌 파일의 지금 내용 */
  text(file: string): string | null {
    const replaced = this.overlay.get(file);
    if (replaced !== undefined) return replaced;
    const relative = this.inside(file);
    return relative && readFileSync(path.join(this.root, relative), "utf8");
  }

  /** 프로젝트의 모든 파일 이름. 심볼릭 링크와 숨김 폴더는 따라가지 않는다 */
  names(): string[] {
    if (!this.list) {
      const found: string[] = [];
      const walk = (dir: string) => {
        for (const entry of readdirSync(path.join(this.root, dir), { withFileTypes: true })) {
          const child = dir ? `${dir}/${entry.name}` : entry.name;
          if (entry.isDirectory()) {
            if (!entry.name.startsWith(".") && !SKIP_DIRS.has(entry.name)) walk(child);
          } else if (entry.isFile()) found.push(child);
        }
      };
      walk("");
      this.list = found.sort();
    }
    return this.list;
  }

  /** 프로젝트의 모든 JS·TS 소스 */
  all(): SourceFile[] {
    return this.names().flatMap((name) => (EXTENSIONS.includes(path.extname(name)) && !name.endsWith(".d.ts") ? (this.file(name) ?? []) : []));
  }

  vueFiles(): SourceFile[] {
    return this.names().flatMap((name) => (name.endsWith(".vue") ? (this.file(name) ?? []) : []));
  }

  private candidates(from: SourceFile, source: string): string[] {
    const absolute = path.join(this.root, from.path);
    return source.startsWith(".") ? [path.resolve(path.dirname(absolute), source)] : (this.matcher(path.dirname(absolute))?.(source) ?? []);
  }

  /** import한 스타일 파일의 상대 경로 */
  asset(from: SourceFile, source: string): string | null {
    for (const candidate of this.candidates(from, source)) {
      const file = this.inside(candidate);
      if (file) return file;
    }
    return null;
  }

  private resolveModule(from: SourceFile, source: string): SourceFile | null {
    for (const base of this.candidates(from, source)) {
      const stem = base.replace(/\.(js|jsx|mjs)$/, "");
      const tries = [base, ...EXTENSIONS.flatMap((e) => [base + e, stem + e]), ...EXTENSIONS.map((e) => path.join(base, `index${e}`))];
      for (const candidate of tries) {
        const file = this.file(candidate);
        if (file) return file;
      }
    }
    return null;
  }

  private matcher(dir: string) {
    let matcher = this.matchers.get(dir);
    if (matcher === undefined) {
      matcher = null;
      for (const name of ["tsconfig.json", "jsconfig.json"]) {
        try {
          const config = getTsconfig(dir, name);
          if (config) matcher = createPathsMatcher(config);
        } catch {
          // 설정이 깨져 있으면 별칭 없이 진행하고, 못 찾은 이름은 뒤에서 거절된다
        }
        if (matcher) break;
      }
      this.matchers.set(dir, matcher);
    }
    return matcher;
  }

  /** node가 있는 자리에서 name이 무엇인지 안쪽 범위부터 찾는다 */
  lookup(file: SourceFile, name: string, node: Node): Binding | null {
    for (let scope: Node | undefined = node; scope; scope = file.parents.get(scope)) {
      let found: Binding | null = null;
      if (isFunction(scope) || /^(ObjectMethod|ClassMethod|ClassPrivateMethod)$/.test(scope.type)) {
        for (const [index, param] of scope.params.entries()) found ??= bindParam(scope, index, param, name);
      } else if (scope.type === "Program" || scope.type === "BlockStatement") {
        for (const statement of scope.body) found ??= bindStatement(statement, name);
        if (found?.kind === "opaque") found = this.fromProps(file, scope, name) ?? found;
      } else if (/^For(In|Of)?Statement$/.test(scope.type)) {
        const head = scope.left ?? scope.init;
        if (head?.type === "VariableDeclaration" && bindStatement(head, name)) found = { kind: "opaque" };
      } else if (scope.type === "CatchClause" && scope.param?.name === name) found = { kind: "opaque" };
      if (found) return found;
    }
    return null;
  }

  /** const { variant = "primary" } = props */
  private fromProps(file: SourceFile, scope: Node, name: string): Binding | null {
    for (const statement of scope.body as Node[]) {
      if (statement.type !== "VariableDeclaration" || statement.kind !== "const") continue;
      for (const declarator of statement.declarations as Node[]) {
        if (declarator.id.type !== "ObjectPattern" || declarator.init?.type !== "Identifier") continue;
        const inner = bindParam(scope, 0, declarator.id, name);
        if (inner?.kind !== "param") continue;
        const parent = file.parents.get(scope);
        const outer = parent && this.lookup(file, declarator.init.name, parent);
        if (outer?.kind === "param" && outer.prop === null && !outer.rest) {
          return { ...outer, prop: inner.prop, rest: inner.rest, fallback: inner.fallback };
        }
      }
    }
    return null;
  }

  /** 이름을 최상위 선언까지 따라간다. import 별칭과 재수출을 모두 지난다 */
  define(file: SourceFile, name: string, node: Node): Definition | null {
    const binding = this.lookup(file, name, node);
    if (binding?.kind === "local") return { file, name, decl: binding.decl, value: binding.value, constant: binding.constant };
    if (binding?.kind === "import") return this.followImport(file, binding.source, binding.imported);
    return null;
  }

  defineType(file: SourceFile, name: string): Definition | null {
    for (const statement of file.program.body as Node[]) {
      const decl = statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
      if (/^TS(TypeAlias|Interface)Declaration$/.test(decl?.type) && decl.id.name === name) {
        return { file, name, decl, value: decl, constant: true };
      }
    }
    const imported = bindImport(file.program, name);
    if (!imported) return null;
    const target = this.resolveModule(file, imported.source);
    return target && this.exported(target, imported.imported, true);
  }

  private followImport(file: SourceFile, source: string, imported: string): Definition | null {
    const target = this.resolveModule(file, source);
    return target && this.exported(target, imported, false);
  }

  /** <UI.Button>, <Button> 모두 처리한다 */
  defineJsx(file: SourceFile, name: Node): Definition | null {
    if (name.type === "JSXIdentifier") {
      return /^[a-z]/.test(name.name) ? null : this.define(file, name.name, name);
    }
    if (name.type !== "JSXMemberExpression" || name.object.type !== "JSXIdentifier") return null;
    const binding = this.lookup(file, name.object.name, name);
    if (binding?.kind !== "import" || binding.imported !== "*") return null;
    return this.followImport(file, binding.source, name.property.name);
  }

  private exported(file: SourceFile, name: string, type: boolean, seen = new Set<string>()): Definition | null {
    const visit = `${file.path}#${name}`;
    if (seen.has(visit) || name === "*") return null;
    seen.add(visit);
    if (file.path.endsWith(".vue") && name === "default") {
      return { file, name: path.basename(file.path, ".vue"), decl: file.program, value: file.program, constant: true };
    }
    const own = (local: string) => (type ? this.defineType(file, local) : this.define(file, local, file.program));
    const stars: Node[] = [];
    for (const statement of file.program.body as Node[]) {
      if (statement.type === "ExportDefaultDeclaration" && name === "default") {
        const decl = statement.declaration as Node;
        if (decl.type === "Identifier") return own(decl.name);
        return { file, name: decl.id?.name ?? "default", decl, value: decl, constant: true };
      }
      if (statement.type === "ExportAllDeclaration") stars.push(statement);
      if (statement.type !== "ExportNamedDeclaration") continue;
      if (statement.declaration) {
        const decl = statement.declaration as Node;
        if (type ? decl.id?.name === name : bindStatement(decl, name)) return own(name);
      }
      for (const specifier of (statement.specifiers ?? []) as Node[]) {
        if ((specifier.exported?.name ?? specifier.exported?.value) !== name || !specifier.local) continue;
        const local = specifier.local.name ?? specifier.local.value;
        if (!statement.source) return own(local);
        const target = this.resolveModule(file, statement.source.value);
        return target && this.exported(target, local, type, seen);
      }
    }
    if (name === "default") return null;
    for (const statement of stars) {
      const target = this.resolveModule(file, statement.source.value);
      const found = target && this.exported(target, name, type, seen);
      if (found) return found;
    }
    return null;
  }

  /** forwardRef·memo로 감싼 컴포넌트의 실제 함수를 찾는다 */
  functionOf(definition: Definition | null): { file: SourceFile; fn: Node } | null {
    let file = definition?.file;
    let node = definition?.value;
    for (let depth = 0; file && node && depth < 8; depth++) {
      node = unwrap(node);
      if (isFunction(node)) return { file, fn: node };
      if (node.type === "Identifier") {
        const next = this.define(file, node.name, node);
        file = next?.file;
        node = next?.value;
      } else if (node.type === "CallExpression" && /^(memo|forwardRef|observer)$/.test(calleeName(node) ?? "")) {
        node = node.arguments[0];
      } else return null;
    }
    return null;
  }
}

export function calleeName(call: Node): string | null {
  const callee = call.callee as Node;
  return callee.type === "Identifier" ? callee.name : callee.type === "MemberExpression" ? (callee.property.name ?? null) : null;
}

function bindImport(program: Node, name: string): { source: string; imported: string } | null {
  for (const statement of program.body as Node[]) {
    if (statement.type !== "ImportDeclaration") continue;
    for (const specifier of statement.specifiers as Node[]) {
      if (specifier.local.name !== name) continue;
      const imported =
        specifier.type === "ImportDefaultSpecifier"
          ? "default"
          : specifier.type === "ImportNamespaceSpecifier"
            ? "*"
            : (specifier.imported.name ?? specifier.imported.value);
      return { source: statement.source.value, imported };
    }
  }
  return null;
}

function bindStatement(statement: Node, name: string): Binding | null {
  if (statement.type === "ImportDeclaration") {
    const found = bindImport({ body: [statement] } as unknown as Node, name);
    return found && { kind: "import", ...found };
  }
  const decl = (/^Export(Named|Default)Declaration$/.test(statement.type) ? statement.declaration : statement) as Node | null;
  if (!decl) return null;
  if (/^(FunctionDeclaration|ClassDeclaration)$/.test(decl.type) && decl.id?.name === name) {
    return { kind: "local", value: decl, decl, constant: true };
  }
  if (decl.type !== "VariableDeclaration") return null;
  for (const declarator of decl.declarations as Node[]) {
    if (declarator.id.type === "Identifier") {
      if (declarator.id.name !== name) continue;
      return declarator.init
        ? { kind: "local", value: declarator.init, decl: declarator, constant: decl.kind === "const" }
        : { kind: "opaque" };
    }
    if (patternHas(declarator.id, name)) return { kind: "opaque" };
  }
  return null;
}

function patternHas(pattern: Node | null, name: string): boolean {
  if (!pattern) return false;
  switch (pattern.type) {
    case "Identifier":
      return pattern.name === name;
    case "AssignmentPattern":
      return patternHas(pattern.left, name);
    case "RestElement":
      return patternHas(pattern.argument, name);
    case "ArrayPattern":
      return pattern.elements.some((e: Node | null) => patternHas(e, name));
    case "ObjectPattern":
      return pattern.properties.some((p: Node) => patternHas(p.type === "RestElement" ? p : p.value, name));
    default:
      return false;
  }
}

function bindParam(fn: Node, index: number, param: Node, name: string): Binding | null {
  if (!patternHas(param, name)) return null;
  const inner = param.type === "AssignmentPattern" ? param.left : param;
  if (inner.type === "Identifier") {
    return { kind: "param", fn, index, prop: null, rest: false, fallback: param.type === "AssignmentPattern" ? param.right : null };
  }
  if (inner.type !== "ObjectPattern") return { kind: "opaque" };
  for (const property of inner.properties as Node[]) {
    if (property.type === "RestElement") {
      if (property.argument.name === name) return { kind: "param", fn, index, prop: null, rest: true, fallback: null };
      continue;
    }
    const value = property.value as Node;
    const target = value.type === "AssignmentPattern" ? value.left : value;
    if (target.type === "Identifier" && target.name === name) {
      const prop = keyName(property);
      if (prop === null) return { kind: "opaque" };
      return { kind: "param", fn, index, prop, rest: false, fallback: value.type === "AssignmentPattern" ? value.right : null };
    }
  }
  return { kind: "opaque" };
}
