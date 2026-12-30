import { Refusal } from "./errors";
import { appendUnionMember, type TextEdit } from "./edits";
import { keyName, typeArgs, type Node, type Project, type SourceFile } from "./project";
import type { Shared } from "./system";

const NOT_FOUND = "종류(variant)의 타입을 찾지 못해 새 종류를 안전하게 추가할 수 없습니다.";

interface Site {
  file: SourceFile;
  node: Node;
}

const typeName = (node: Node): string => node.typeName?.name ?? node.typeName?.right?.name ?? node.expression?.name ?? node.expression?.property?.name ?? "";
const isTyped = (file: SourceFile) => /\.(ts|tsx|mts)$/.test(file.path);

/** 새 종류를 받아들이도록 타입을 넓힌다. 넓힐 곳을 하나라도 모르면 거절한다 */
export class VariantType {
  private readonly edits = new Map<Node, TextEdit>();
  private readonly aliases = new Set<Node>();

  constructor(
    private readonly project: Project,
    private readonly shared: Shared,
    private readonly name: string,
  ) {}

  widen(): TextEdit[] {
    const axis = this.shared.axis!;
    if (axis.decl) this.widenTable(axis.file, axis.decl);
    for (const param of this.shared.keyParams) {
      if (!isTyped(param.file)) continue;
      const annotation = this.paramType(param.file, param.fn, param.index);
      if (!annotation) {
        // 타입을 적지 않은 매개변수는 strict 모드에서 기본값으로 추론된 string일 때만 남아 있을 수 있다
        if (param.prop === null) continue;
        throw new Refusal(NOT_FOUND);
      }
      if (param.prop === null) this.extend(annotation);
      else {
        const member = this.member(annotation, param.prop);
        if (!member) throw new Refusal(NOT_FOUND);
        if (member !== "derived") this.extend(member);
      }
    }
    this.rejectOtherTables();
    return [...this.edits.values()];
  }

  private widenTable(file: SourceFile, decl: Node): void {
    const types: Node[] = [];
    if (decl.id.typeAnnotation) types.push(decl.id.typeAnnotation.typeAnnotation);
    for (let node = decl.init as Node | undefined; node; node = node.expression) {
      if (/^TS(Satisfies|As)Expression$/.test(node.type) && typeName(node.typeAnnotation) !== "const") types.push(node.typeAnnotation);
      if (!/^TS/.test(node.type)) break;
    }
    for (const type of types) this.widenKeys({ file, node: type });
  }

  private widenKeys(site: Site, depth = 0): void {
    const { file, node } = site;
    if (node.type === "TSTypeReference") {
      const args = typeArgs(node);
      if (/^(Record)$/.test(typeName(node))) return this.extend({ file, node: args[0]! });
      if (/^(Readonly|Partial|Required)$/.test(typeName(node))) return this.widenKeys({ file, node: args[0]! }, depth);
      const alias = this.project.defineType(file, typeName(node));
      if (alias?.value.type === "TSTypeAliasDeclaration" && depth < 8) return this.widenKeys({ file: alias.file, node: alias.value.typeAnnotation }, depth + 1);
    }
    if (node.type === "TSMappedType") return this.extend({ file, node: node.constraint });
    if (node.type === "TSTypeLiteral" && node.members.length === 1 && node.members[0].type === "TSIndexSignature") return;
    throw new Refusal(NOT_FOUND);
  }

  private extend({ file, node }: Site, depth = 0): void {
    if (depth > 12) throw new Refusal(NOT_FOUND);
    const next = (target: Node, at = file) => this.extend({ file: at, node: target }, depth + 1);
    switch (node.type) {
      case "TSStringKeyword":
        return;
      case "TSParenthesizedType":
        return next(node.typeAnnotation);
      case "TSLiteralType":
        if (node.literal.type !== "StringLiteral") break;
        if (node.literal.value !== this.name) this.edits.set(node, appendUnionMember(file, [node], this.name));
        return;
      case "TSUnionType": {
        const literals = (node.types as Node[]).filter((t) => t.type === "TSLiteralType" && t.literal.type === "StringLiteral");
        if (literals.some((t) => t.literal.value === this.name)) return;
        if (literals.length > 0) {
          this.edits.set(node, appendUnionMember(file, literals, this.name));
          return;
        }
        const references = (node.types as Node[]).filter((t) => !/^TS(Undefined|Null)Keyword$/.test(t.type));
        if (references.length !== 1) break;
        return next(references[0]!);
      }
      case "TSTypeOperator":
        // keyof typeof 표는 표에 항목을 더하면 저절로 넓어진다
        if (node.operator === "keyof" && node.typeAnnotation.type === "TSTypeQuery" && this.isOurTable(file, node.typeAnnotation)) return;
        break;
      case "TSIndexedAccessType": {
        const index = node.indexType;
        if (index.type !== "TSLiteralType" || index.literal.type !== "StringLiteral") break;
        const member = this.member({ file, node: node.objectType }, index.literal.value);
        if (member === "derived") return;
        if (member) return this.extend(member, depth + 1);
        break;
      }
      case "TSTypeReference": {
        if (typeName(node) === "NonNullable") return next(typeArgs(node)[0]!);
        const alias = this.project.defineType(file, typeName(node));
        if (alias?.value.type !== "TSTypeAliasDeclaration" || typeArgs(node).length > 0) break;
        this.aliases.add(alias.decl);
        return next(alias.value.typeAnnotation, alias.file);
      }
    }
    throw new Refusal(NOT_FOUND);
  }

  private isOurTable(file: SourceFile, query: Node): boolean {
    const name = query.exprName;
    return name.type === "Identifier" && this.project.define(file, name.name, file.program)?.decl === this.shared.axis!.decl;
  }

  /** 객체 타입에서 속성의 타입을 찾는다. cva에서 끌어온 타입이면 "derived" */
  private member({ file, node }: Site, name: string, depth = 0): Site | "derived" | null {
    if (depth > 12) return null;
    const own = (members: Node[]): Site | null => {
      const found = members.find((m) => m.type === "TSPropertySignature" && keyName(m) === name);
      return found?.typeAnnotation ? { file, node: found.typeAnnotation.typeAnnotation } : null;
    };
    switch (node.type) {
      case "TSParenthesizedType":
        return this.member({ file, node: node.typeAnnotation }, name, depth + 1);
      case "TSTypeLiteral":
        return own(node.members);
      case "TSIntersectionType": {
        const found = (node.types as Node[]).flatMap((t) => this.member({ file, node: t }, name, depth + 1) ?? []);
        return found.find((f) => f !== "derived") ?? found[0] ?? null;
      }
      case "TSInterfaceDeclaration": {
        const direct = own(node.body.body);
        if (direct) return direct;
        for (const parent of node.extends ?? []) {
          const found = this.reference(file, parent, name, depth);
          if (found) return found;
        }
        return null;
      }
      case "TSTypeAliasDeclaration":
        return this.member({ file, node: node.typeAnnotation }, name, depth + 1);
      case "TSTypeReference":
        return this.reference(file, node, name, depth);
      default:
        return null;
    }
  }

  private reference(file: SourceFile, node: Node, name: string, depth: number): Site | "derived" | null {
    const called = typeName(node);
    if (called === "VariantProps") {
      const query = typeArgs(node)[0];
      const target = query?.type === "TSTypeQuery" && query.exprName.type === "Identifier" ? this.project.define(file, query.exprName.name, file.program) : null;
      // 다른 cva의 타입이면 우리 표를 넓혀도 따라오지 않는다
      return target && target.value === this.shared.axis!.owner && this.shared.axis!.label === name ? "derived" : null;
    }
    if (/^(PropsWithChildren|PropsWithRef|Readonly|Partial|Required)$/.test(called) && typeArgs(node)[0]) {
      return this.member({ file, node: typeArgs(node)[0]! }, name, depth + 1);
    }
    const alias = this.project.defineType(file, called);
    return alias && this.member({ file: alias.file, node: alias.value }, name, depth + 1);
  }

  private paramType(file: SourceFile, fn: Node, index: number): Site | null {
    const raw = fn.params[index] as Node;
    const param = raw.type === "AssignmentPattern" ? raw.left : raw;
    if (param.typeAnnotation) return { file, node: param.typeAnnotation.typeAnnotation };
    if (index !== 0) return null;
    // forwardRef<요소, Props>(...) 또는 const Button: FC<Props> = ...
    for (let at = file.parents.get(fn); at; at = file.parents.get(at)) {
      if (at.type === "CallExpression" && typeArgs(at).length > 0) {
        const args = typeArgs(at);
        return { file, node: args.length > 1 ? args[1]! : args[0]! };
      }
      if (at.type === "VariableDeclarator") {
        const annotation = at.id.typeAnnotation?.typeAnnotation as Node | undefined;
        const props = annotation && /^(FC|FunctionComponent|VFC)$/.test(typeName(annotation)) ? typeArgs(annotation)[0] : null;
        return props ? { file, node: props } : null;
      }
      if (/Statement$|^Program$/.test(at.type)) break;
    }
    return null;
  }

  /** 같은 종류 타입을 모두 채워야 하는 다른 표가 있으면 새 종류를 넣는 순간 타입이 깨진다 */
  private rejectOtherTables(): void {
    if (this.aliases.size === 0) return;
    const ours = this.shared.axis!.decl;
    for (const file of this.project.all()) {
      const complete = [
        ...(file.byType.get("TSTypeReference") ?? []).filter((n) => typeName(n) === "Record").map((n) => ({ node: n, key: typeArgs(n)[0] })),
        ...(file.byType.get("TSMappedType") ?? []).filter((n) => !n.optional).map((n) => ({ node: n, key: n.constraint as Node })),
      ];
      for (const { node, key } of complete) {
        if (key?.type !== "TSTypeReference") continue;
        const alias = this.project.defineType(file, typeName(key));
        if (!alias || !this.aliases.has(alias.decl)) continue;
        let at: Node | undefined = node;
        let optional = false;
        while (at && at.type !== "VariableDeclarator" && at !== ours) {
          if (at.type === "TSTypeReference" && typeName(at) === "Partial") optional = true;
          at = file.parents.get(at);
        }
        if (at === ours || optional) continue;
        throw new Refusal(`모든 종류를 빠짐없이 적어야 하는 표가 ${file.path}에 더 있어 새 종류를 안전하게 추가할 수 없습니다.`);
      }
    }
  }
}
