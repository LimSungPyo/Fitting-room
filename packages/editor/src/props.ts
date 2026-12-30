import { keyName, typeArgs, unwrap, type Node, type Project, type SourceFile } from "./project";
import { VARIANT_LABELS } from "./system";

export interface Prop {
  /** 정해진 문자열만 받을 때 그 목록 */
  values: string[];
  /** 넘기지 않았을 때의 값. 알 수 없으면 null */
  fallback: string | null;
}
export type Props = Map<string, Prop>;

const textOf = (node: Node | null | undefined): string | null => {
  const value = node && unwrap(node);
  return value?.type === "StringLiteral" ? value.value : null;
};

function prop(props: Props, name: string): Prop {
  let found = props.get(name);
  if (!found) props.set(name, (found = { values: [], fallback: null }));
  return found;
}

function literals(project: Project, file: SourceFile, type: Node | undefined, depth = 0): string[] {
  if (!type || depth > 5) return [];
  if (type.type === "TSLiteralType" && type.literal.type === "StringLiteral") return [type.literal.value];
  if (type.type === "TSUnionType") return type.types.flatMap((item: Node) => literals(project, file, item, depth + 1));
  if (type.type === "TSParenthesizedType") return literals(project, file, type.typeAnnotation, depth + 1);
  if (type.type === "TSTypeReference" && type.typeName.type === "Identifier") {
    const found = project.defineType(file, type.typeName.name);
    if (found?.value.type === "TSTypeAliasDeclaration") return literals(project, found.file, found.value.typeAnnotation, depth + 1);
  }
  return [];
}

/** 타입에 적힌 props를 읽는다 */
export function readType(project: Project, file: SourceFile, type: Node | undefined, props: Props, depth = 0): void {
  if (!type || depth > 5) return;
  if (type.type === "TSIntersectionType") return type.types.forEach((item: Node) => readType(project, file, item, props, depth + 1));
  if (type.type === "TSTypeReference" && type.typeName.type === "Identifier") {
    const found = project.defineType(file, type.typeName.name);
    if (!found) return;
    const { value } = found;
    return readType(project, found.file, value.type === "TSTypeAliasDeclaration" ? value.typeAnnotation : value.body, props, depth + 1);
  }
  const members: Node[] = type.type === "TSTypeLiteral" ? type.members : type.type === "TSInterfaceBody" ? type.body : [];
  for (const member of members) {
    const name = member.type === "TSPropertySignature" ? keyName(member) : null;
    if (name) prop(props, name).values.push(...literals(project, file, member.typeAnnotation?.typeAnnotation));
  }
}

function readObject(project: Project, file: SourceFile, node: Node | undefined, props: Props): void {
  const value = node && unwrap(node);
  if (value?.type === "ArrayExpression") {
    for (const item of value.elements as Node[]) if (textOf(item) !== null) prop(props, textOf(item)!);
  }
  if (value?.type !== "ObjectExpression") return;
  for (const property of value.properties as Node[]) {
    const name = property.type === "ObjectProperty" ? keyName(property) : null;
    if (!name) continue;
    const found = prop(props, name);
    const options = unwrap(property.value);
    if (options.type !== "ObjectExpression") continue;
    for (const option of options.properties as Node[]) {
      if (keyName(option) === "default") found.fallback = textOf(option.value);
      const cast = keyName(option) === "type" && option.value?.type === "TSAsExpression" ? option.value.typeAnnotation : null;
      if (cast) found.values.push(...literals(project, file, typeArgs(cast)[0]));
    }
  }
}

function readPattern(pattern: Node, props: Props): void {
  for (const property of pattern.properties as Node[]) {
    const name = property.type === "ObjectProperty" ? keyName(property) : null;
    if (name && property.value.type === "AssignmentPattern") prop(props, name).fallback = textOf(property.value.right);
    else if (name) prop(props, name);
  }
}

/** defineProps, withDefaults, props 옵션 가운데 무엇으로 적었든 읽는다 */
export function vueProps(project: Project, file: SourceFile): Props {
  const props: Props = new Map();
  for (const call of file.byType.get("CallExpression") ?? []) {
    if (call.callee.name === "defineProps") {
      readType(project, file, typeArgs(call)[0], props);
      readObject(project, file, call.arguments[0], props);
      let outer = file.parents.get(call);
      if (outer?.type === "CallExpression" && outer.callee.name === "withDefaults") outer = file.parents.get(outer);
      if (outer?.type === "VariableDeclarator" && outer.id.type === "ObjectPattern") readPattern(outer.id, props);
    }
    if (call.callee.name === "withDefaults") {
      for (const property of (call.arguments[1]?.properties ?? []) as Node[]) {
        const name = keyName(property);
        if (name) prop(props, name).fallback = textOf(property.value);
      }
    }
  }
  const exported = (file.byType.get("ExportDefaultDeclaration") ?? [])[0]?.declaration as Node | undefined;
  const options = exported?.type === "CallExpression" ? (exported.arguments[0] as Node | undefined) : exported && unwrap(exported);
  if (options?.type === "ObjectExpression") {
    readObject(project, file, (options.properties as Node[]).find((p) => p.type === "ObjectProperty" && keyName(p) === "props")?.value, props);
  }
  return props;
}

export interface JsxProps {
  props: Props;
  /** 컴포넌트 안에서 그 값을 가리키는 식 */
  reference(name: string): string | null;
}

export function jsxProps(project: Project, file: SourceFile, fn: Node): JsxProps {
  const props: Props = new Map();
  const first = fn.params[0] as Node | undefined;
  const param = first?.type === "AssignmentPattern" ? (first.left as Node) : first;
  readType(project, file, param?.typeAnnotation?.typeAnnotation, props);
  if (param?.type === "ObjectPattern") readPattern(param, props);
  return {
    props,
    reference(name) {
      if (param?.type === "Identifier") return `${param.name}.${name}`;
      for (const property of (param?.properties ?? []) as Node[]) {
        if (property.type !== "ObjectProperty" || keyName(property) !== name) continue;
        const target = property.value.type === "AssignmentPattern" ? property.value.left : property.value;
        return target.type === "Identifier" ? target.name : null;
      }
      return null;
    },
  };
}

/** 종류를 정하는 prop의 이름. button의 type처럼 모양과 상관없는 것은 뺀다 */
export function variantProp(props: Props): string | null {
  const names = [...props].filter(([, { values, fallback }]) => ![...values, fallback].some((v) => /^(submit|reset)$/.test(v ?? "") || v === "button"));
  for (const pattern of VARIANT_LABELS) {
    // type, color 같은 흔한 이름은 고를 수 있는 값이 적혀 있을 때만 종류로 본다
    const found = names.find(([name, { values }]) => pattern.test(name) && (/variant|kind|intent|appearance/i.test(name) || values.length > 1));
    if (found) return found[0];
  }
  return null;
}
