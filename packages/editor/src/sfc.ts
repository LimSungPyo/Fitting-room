import { NodeTypes, parse, type AttributeNode, type DirectiveNode, type ElementNode } from "@vue/compiler-dom";

export type { AttributeNode, DirectiveNode, ElementNode };

export interface Sfc {
  template: ElementNode | null;
  scripts: ElementNode[];
  styles: ElementNode[];
  /** 템플릿의 모든 태그를 적힌 순서대로 */
  elements: ElementNode[];
  parents: Map<ElementNode, ElementNode>;
}

const isElement = (node: { type: number }): node is ElementNode => node.type === NodeTypes.ELEMENT;

export function staticAttribute(node: ElementNode, name: string): AttributeNode | null {
  return (node.props.find((p) => p.type === NodeTypes.ATTRIBUTE && p.name === name) as AttributeNode | undefined) ?? null;
}

/** :name="…" */
export function boundAttribute(node: ElementNode, name: string): DirectiveNode | null {
  return (
    (node.props.find(
      (p) => p.type === NodeTypes.DIRECTIVE && p.name === "bind" && p.arg?.type === NodeTypes.SIMPLE_EXPRESSION && p.arg.isStatic && p.arg.content === name,
    ) as DirectiveNode | undefined) ?? null
  );
}

export const expressionOf = (directive: DirectiveNode | null): string | null =>
  directive?.exp?.type === NodeTypes.SIMPLE_EXPRESSION ? directive.exp.loc.source : null;

export const hasDirective = (node: ElementNode, name: RegExp): boolean => node.props.some((p) => p.type === NodeTypes.DIRECTIVE && name.test(p.name));

/** 읽을 수 없는 .vue 파일이면 null */
export function parseSfc(text: string): Sfc | null {
  let failed = false;
  const root = parse(text, { parseMode: "sfc", comments: true, onError: () => (failed = true) });
  if (failed) return null;
  const blocks = root.children.filter(isElement);
  const template = blocks.find((node) => node.tag === "template") ?? null;
  const elements: ElementNode[] = [];
  const parents = new Map<ElementNode, ElementNode>();
  const visit = (node: ElementNode) => {
    for (const child of node.children.filter(isElement)) {
      elements.push(child);
      parents.set(child, node);
      visit(child);
    }
  };
  if (template) visit(template);
  return { template, scripts: blocks.filter((n) => n.tag === "script"), styles: blocks.filter((n) => n.tag === "style"), elements, parents };
}

export function contentRange(block: ElementNode): { start: number; end: number } {
  const start = block.loc.start.offset + block.loc.source.indexOf(">", lastPropEnd(block) - block.loc.start.offset) + 1;
  const close = block.loc.source.lastIndexOf("</");
  return { start, end: close < 0 ? block.loc.end.offset : block.loc.start.offset + close };
}

const lastPropEnd = (block: ElementNode) => block.props.at(-1)?.loc.end.offset ?? block.loc.start.offset;

/** 스크립트가 아닌 곳을 공백으로 바꾼다. 줄과 칸이 원래 파일과 같다 */
export function scriptOnly(text: string): string {
  const sfc = parseSfc(text);
  if (!sfc) throw new Error("읽을 수 없는 Vue 파일입니다.");
  const ranges = sfc.scripts.filter((node) => !staticAttribute(node, "src")).map(contentRange);
  const blank = (part: string) => part.replace(/[^\r\n]/g, " ");
  let result = "";
  let at = 0;
  for (const { start, end } of ranges) {
    result += blank(text.slice(at, start)) + text.slice(start, end);
    at = end;
  }
  return result + blank(text.slice(at));
}
