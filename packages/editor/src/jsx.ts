import path from "node:path";
import { parseStyleClass } from "@fitting-room/catalog";
import type { PickedElement } from "@fitting-room/contract";
import { applyEdits, newline, printJsxValue, type TextEdit } from "./edits";
import { Refusal } from "./errors";
import { enclosingFunction, literalText } from "./evaluate";
import { isOwn } from "./history";
import { isIcon, printCondition, type Changes, type Entry, type PlainSelection, type Site, type Use } from "./plain";
import { insertAttribute } from "./plan";
import { calleeName, unwrap, type Node, type Project, type SourceFile } from "./project";
import { jsxProps, variantProp } from "./props";
import { mentions, updateStylesheet } from "./stylesheet";
import { attribute, declarationOf, findElement, locate, Selector, type Element } from "./system";

const JOINERS = /^(cn|cx|clsx|classnames|classNames|twMerge|twJoin)$/;
const STYLE_FILE = /\.(css|scss|less)$/;
const MODULE_FILE = /\.module\.(css|scss|less)$/;

// ── 스타일을 적을 파일 ─────────────────────────────────
interface Destination {
  path: string;
  /** CSS Modules면 import한 이름 */
  module: string | null;
  /** 아직 연결하지 않았을 때 넣을 import */
  connect: TextEdit | null;
}

/** 이 파일이 이미 쓰는 스타일 파일, 없으면 앱 전용 파일 하나 */
function destinationOf(project: Project, file: SourceFile): Destination {
  const imports = (file.byType.get("ImportDeclaration") ?? []).flatMap((node) => {
    const source = node.source.value as string;
    const target = STYLE_FILE.test(source) ? project.asset(file, source) : null;
    return target ? [{ node, target }] : [];
  });
  for (const { node, target } of imports) {
    const local = (node.specifiers as Node[]).find((s) => /^Import(Default|Namespace)Specifier$/.test(s.type));
    if (MODULE_FILE.test(target) && local) return { path: target, module: local.local.name, connect: null };
  }
  const plain = imports.find(({ node, target }) => !MODULE_FILE.test(target) && node.specifiers.length === 0);
  if (plain) return { path: plain.target, module: null, connect: null };

  // Next의 pages 폴더에서는 _app 밖에서 일반 CSS를 연결할 수 없다
  const needsModule = project.names().some((name) => /^(src\/)?pages\//.test(name)) && !!dependencies(project).next;
  const dir = project.names().some((name) => name.startsWith("src/")) ? "src/" : "";
  const target = `${dir}fitting-room${needsModule ? ".module" : ""}.css`;
  let source = path.posix.relative(path.posix.dirname(file.path), target);
  if (!source.startsWith(".")) source = `./${source}`;
  const last = (file.program.body as Node[]).findLast((node) => node.type === "ImportDeclaration");
  const quote = last && file.text[last.source.start] === "'" ? "'" : '"';
  const semicolon = !last || file.text[last.end - 1] === ";" ? ";" : "";
  const local = needsModule ? "fittingRoom" : null;
  const text = `import ${local ? `${local} from ` : ""}${quote}${source}${quote}${semicolon}`;
  const eol = newline(file);
  const directive = (file.program.directives as Node[]).at(-1);
  const after = last ?? directive;
  const connect = after
    ? { file, start: after.end, end: after.end, text: `${eol}${last ? "" : eol}${text}` }
    : { file, start: 0, end: 0, text: `${text}${eol}` };
  return { path: target, module: local, connect };
}

/** target을 연결한 import를 모두 빼, destinationOf가 넣기 전 모양으로 되돌린다 */
function disconnect(project: Project, changes: Changes, target: string): void {
  const next = project.withOverlay(new Map([...changes.files].map(([file, { after }]) => [file, after])));
  const edits = next.all().flatMap((file) => {
    const imports = file.byType.get("ImportDeclaration") ?? [];
    const directive = (file.program.directives as Node[]).at(-1);
    return imports.flatMap((node): TextEdit[] => {
      if (next.asset(file, node.source.value) !== target) return [];
      if (node.start === 0) return [{ file, start: 0, end: node.end + /^(\r?\n)?/.exec(file.text.slice(node.end))![0].length, text: "" }];
      // "use client" 뒤에 첫 import로 넣을 때는 빈 줄도 하나 넣었다
      const spaced = directive && node === imports[0] && /^(\r?\n){2}$/.test(file.text.slice(directive.end, node.start));
      const start = spaced ? directive.end : node.start - /(\r?\n)?$/.exec(file.text.slice(0, node.start))![0].length;
      return [{ file, start, end: node.end, text: "" }];
    });
  });
  for (const [file, { after }] of applyEdits(edits)) changes.set(file, after);
}

export function dependencies(project: Project): Record<string, string> {
  try {
    const manifest = JSON.parse(project.text("package.json") ?? "{}");
    return { ...manifest.dependencies, ...manifest.devDependencies };
  } catch {
    return {};
  }
}

// ── className에 붙인 것 읽고 쓰기 ───────────────────────
const OWN = /^(?:([\s\S]+) && )?(?:(["'])(fr-[\w-]+)\2|\w+\[(["'])(fr-[\w-]+)\4\])$/;

function readOwn(text: string): { name: string; condition: string | null } | null {
  const found = OWN.exec(text.trim());
  const name = found?.[3] ?? found?.[5];
  if (!name || !parseStyleClass(name)) return null;
  return { name, condition: found![1]?.replace(/^\((.*)\)$/, "$1") ?? null };
}

/** [a, b].filter(Boolean).join(" ") */
function joined(node: Node): Node[] | null {
  if (node.type !== "CallExpression" || calleeName(node) !== "join") return null;
  const inner = node.callee.object as Node | undefined;
  if (inner?.type !== "CallExpression" || calleeName(inner) !== "filter") return null;
  return inner.callee.object?.type === "ArrayExpression" ? inner.callee.object.elements : null;
}

function changeClass(file: SourceFile, element: Node, module: string | null, add: Entry | null, drop: Parameters<Site["change"]>[1]): TextEdit[] {
  const written = attribute(element, "className");
  const source = (node: Node) => file.text.slice(node.start, node.end);
  const stripped = (text: string) =>
    text.replace(/(\s*)(\S+)/g, (all, _space, token: string) => (parseStyleClass(token) && drop(token, null) ? "" : all));
  const several = (add?.condition?.values.length ?? 0) > 1 && add!.condition!.operator === "===";
  const condition = add?.condition ? printCondition(add.condition) : null;
  const entry = add && `${condition ? `${several ? `(${condition})` : condition} && ` : ""}${module ? `${module}["${add.name}"]` : `"${add.name}"`}`;

  const value = written?.value ? unwrap(written.value) : null;
  const literal = value ? literalText(value) : "";
  let next: string | null;
  if (literal !== null) {
    const text = stripped(literal);
    if (!entry && text === literal) return [];
    const own = text.trim() ? printJsxValue(text, "double") : null;
    if (!entry) next = own;
    else if (!module && !condition) next = printJsxValue(text.trim() ? `${text.trimEnd()} ${add!.name}` : add!.name, "double");
    else if (!own) next = condition ? `{[${entry}].filter(Boolean).join(" ")}` : `{${entry}}`;
    else next = `{[${JSON.stringify(text.trim())}, ${entry}].filter(Boolean).join(" ")}`;
  } else {
    const list = joined(value!);
    const call = value!.type === "CallExpression" && JOINERS.test(calleeName(value!) ?? "") ? (value!.arguments as Node[]) : null;
    const items = list ?? call ?? [value!];
    const kept = items.map(source).filter((text) => {
      const own = readOwn(text);
      return !own || !drop(own.name, own.condition);
    });
    if (!entry && kept.length === items.length) return [];
    if (entry) kept.push(entry);
    if (call) next = `{${source(value!.callee)}(${kept.join(", ")})}`;
    else if (kept.length === 0) next = null;
    else if (kept.length === 1 && !condition && !readOwn(kept[0]!)?.condition) next = /^"[^"\\]*"$/.test(kept[0]!) ? kept[0]! : `{${kept[0]}}`;
    else next = `{[${kept.join(", ")}].filter(Boolean).join(" ")}`;
  }
  if (!written) return next === null ? [] : [insertAttribute(file, element, `className=${next}`)];
  if (next === null) {
    const start = written.start - /\s*$/.exec(file.text.slice(0, written.start))![0].length;
    return [{ file, start, end: written.end, text: "" }];
  }
  if (written.value && source(written.value) === next) return [];
  return [{ file, start: written.start, end: written.end, text: `className=${next}` }];
}

/** 뒤에 펼친 것이 붙인 클래스를 덮어쓰는지. caller면 쓰는 쪽에서 className을 넘길 때만 덮어쓴다 */
function overridden(project: Project, file: SourceFile, element: Node): "caller" | "unknown" | null {
  const attributes = element.attributes as Node[];
  const position = attributes.findLastIndex((a) => a.type === "JSXAttribute" && a.name.name === "className");
  const found = attributes.slice(position + 1).flatMap((a) => {
    if (a.type !== "JSXSpreadAttribute") return [];
    const name = a.argument.type === "Identifier" ? (a.argument.name as string) : null;
    const binding = name ? project.lookup(file, name, a) : null;
    if (binding?.kind !== "param" || binding.prop !== null || binding.index !== 0) return ["unknown" as const];
    if (!binding.rest) return ["caller" as const];
    const param = binding.fn.params[binding.index] as Node;
    const pattern = param.type === "AssignmentPattern" ? param.left : param;
    return (pattern.properties as Node[]).some((p) => p.type === "ObjectProperty" && p.key.name === "className") ? [] : ["caller" as const];
  });
  return found.includes("unknown") ? "unknown" : (found[0] ?? null);
}

/** Tailwind를 쓰지 않는 React 화면에서 고른 것 */
export function selectJsx(project: Project, picked: PickedElement): PlainSelection {
  const at = picked.chain[0]?.location;
  const file = at ? project.file(at.file) : null;
  const node = file && findElement(file, at!);
  if (!file || !node) throw new Refusal("화면에서 고른 요소를 코드에서 찾지 못했습니다. 화면을 새로 고친 뒤 다시 골라 주세요.");
  const selector = new Selector(project);
  const host: Element = { file, node };
  if (!selector.isPlainTag(host)) throw new Refusal("외부 패키지나 styled 방식으로 만든 컴포넌트라 원래 모양을 알 수 없어 안전하게 바꿀 수 없습니다.");

  const destinations = new Map<SourceFile, Destination>();
  const destination = (from: SourceFile) => {
    if (!destinations.has(from)) destinations.set(from, destinationOf(project, from));
    return destinations.get(from)!;
  };
  const siteOf = ({ file: from, node: element }: Element): Site => ({
    file: from,
    location: locate(from, element),
    ranges: () => {
      const written = attribute(element, "className");
      return written ? [{ start: written.start, end: written.end }] : [];
    },
    problem: overridden(project, from, element) ? "펼친 props가 className을 덮어쓸 수 있어 안전하게 바꿀 수 없습니다." : null,
    change(add, drop) {
      const { module, connect } = destination(from);
      const edits = changeClass(from, element, module, add, drop);
      if (add && connect) edits.push(connect);
      return edits;
    },
  });

  const site = siteOf(host);
  const { items } = selector.evaluation(host);
  const fn = enclosingFunction(file, node);
  const used = fn && selector.isWrapper(host, items) ? selector.componentUsages(fn) : [];
  let component: PlainSelection["component"] = null;
  let fit = isIcon(picked);
  if (fn && used.length > 0) {
    const { props, reference } = jsxProps(project, file, fn);
    const name = variantProp(props);
    const expression = name && reference(name);
    const uses: Use[] = used.map((element) => {
      const attributes = element.node.attributes as Node[];
      const given = name ? attribute(element.node, name) : null;
      const spread = attributes.slice(given ? attributes.indexOf(given) : 0).some((a) => a.type === "JSXSpreadAttribute");
      const variant = !name || spread ? null : given ? given.value && literalText(unwrap(given.value)) : props.get(name)!.fallback;
      return { site: siteOf(element), variant };
    });
    const passesClass = used.some(({ node: { attributes } }) => attributes.some((a: Node) => a.type === "JSXSpreadAttribute" || a.name.name === "className"));
    const outer = picked.chain[1]?.location;
    const outerFile = outer ? project.file(outer.file) : null;
    const outerNode = outerFile && findElement(outerFile, outer!);
    const declaration = declarationOf(file, fn);
    fit ||= [...props.keys()].some((key) => /^size$/i.test(key));
    component = {
      name: declaration.name,
      definition: locate(file, declaration.node),
      hosts: [passesClass || overridden(project, file, node) !== "caller" ? site : { ...site, problem: null }],
      uses,
      use: uses[used.findIndex((element) => element.node === outerNode)] ?? null,
      closed: items.some((item) => item.t === "pass") ? null : "컴포넌트가 밖에서 준 className을 쓰지 않아 이 버튼만 따로 바꿀 수 없습니다.",
      variant: expression ? { expression, values: [...new Set([...props.get(name)!.values, ...uses.flatMap(({ variant }) => variant ?? [])])] } : null,
    };
  }

  const twins = [site];
  if (!component) {
    const textOf = (element: Element) => {
      const value = attribute(element.node, "className")?.value as Node | undefined;
      return value ? element.file.text.slice(value.start, value.end) : "";
    };
    for (const from of project.all()) {
      for (const other of from.byType.get("JSXOpeningElement") ?? []) {
        if (other === node || other.name.type !== "JSXIdentifier" || other.name.name !== node.name.name || textOf({ file: from, node: other }) !== textOf(host)) continue;
        const twin = siteOf({ file: from, node: other });
        if (!twin.problem) twins.push(twin);
      }
    }
  }

  function finish(changes: Changes): void {
    const needed = new Map<string, string[]>();
    for (const [name, classes] of changes.added) {
      const { path: target } = destination(project.file(name)!);
      needed.set(target, [...(needed.get(target) ?? []), ...classes]);
    }
    // 클래스를 뺀 파일이 쓰던 스타일도 치운다
    for (const name of [...changes.files.keys()]) needed.set(destination(project.file(name)!).path, needed.get(destination(project.file(name)!).path) ?? []);
    const sources = project.all().map((source) => changes.text(source.path));
    for (const [target, classes] of needed) {
      const before = changes.text(target);
      const after = updateStylesheet(before, classes, (name) => sources.some((text) => mentions(text, name)), changes.tuned);
      // 앱이 만든 파일은 비면 지워지므로, 없는 파일을 import하지 않게 먼저 연결을 끊는다
      if (isOwn(target) && before !== "" && after === "") disconnect(project, changes, target);
      changes.set(target, after);
    }
  }
  return { component, site, twins, fit, finish };
}
