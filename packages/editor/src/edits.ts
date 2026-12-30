import { print, types } from "recast";
import { splitTokens } from "./classes";
import type { StaticItem } from "./evaluate";
import type { Node, SourceFile } from "./project";

export interface TextEdit {
  file: Pick<SourceFile, "path" | "text">;
  start: number;
  end: number;
  text: string;
}

/**
 * 새 조각만 recast로 찍고 나머지 원문은 손대지 않는다.
 * recast로 파일 전체를 다시 찍으면 탭과 줄 끝이 바뀔 수 있어 "고치지 않은 줄은 그대로"를 지킬 수 없다.
 */
export function printString(value: string, quote: "single" | "double"): string {
  return print(types.builders.stringLiteral(value), { quote }).code;
}

export function quoteOf(file: SourceFile, node: Node): "single" | "double" {
  return file.text[node.start] === "'" ? "single" : "double";
}

const inJsx = (file: SourceFile, node: Node) => file.parents.get(node)?.type === "JSXAttribute";

export function printJsxValue(value: string, quote: "single" | "double"): string {
  if (/&[#\w]+;/.test(value) || (value.includes('"') && value.includes("'"))) return `{${printString(value, quote)}}`;
  const mark = value.includes('"') ? "'" : value.includes("'") ? '"' : quote === "single" ? "'" : '"';
  return mark + value + mark;
}

function literalEdit(file: SourceFile, node: Node, value: string): TextEdit {
  if (node.type === "TemplateElement") {
    return { file, start: node.start, end: node.end, text: value.replace(/[\\`]|\$\{/g, "\\$&") };
  }
  const quote = quoteOf(file, node);
  const text = inJsx(file, node) ? printJsxValue(value, quote) : printString(value, quote);
  return { file, start: node.start, end: node.end, text };
}

/** 뺀 클래스 말고는 줄바꿈과 공백을 그대로 둔다 */
function without(text: string, removed: Set<string>): string {
  const lead = /^\s*/.exec(text)![0];
  const trail = lead.length === text.length ? "" : /\s*$/.exec(text)![0];
  const middle = text.slice(lead.length, text.length - trail.length);
  const kept = middle
    .replace(/(\S+)(\s*)/g, (all, token: string) => (removed.has(token) ? "" : all))
    .trimEnd();
  return kept ? lead + kept + trail : lead || trail;
}

/** 문자열 조각들에서 클래스를 빼고 앞뒤에 새 클래스를 넣는다 */
export function rewrite(pieces: StaticItem[], change: { remove?: string[]; prepend?: string[]; append?: string[] }): TextEdit[] {
  const removed = new Set(change.remove);
  const texts = pieces.map((piece) => without(piece.text, removed));
  const first = pieces.findIndex((_, i) => splitTokens(texts[i]!).length > 0);
  const add = (index: number, tokens: string[], front: boolean) => {
    if (tokens.length === 0) return;
    // 원래 클래스가 모두 빠졌어도 옆 조각과 떼어 놓던 앞뒤 공백은 지킨다
    const original = pieces[index]!.text;
    const body = texts[index]!.trim();
    const lead = /^\s*/.exec(original)![0];
    const trail = original.trim() ? /\s*$/.exec(original)![0] : "";
    texts[index] = lead + (front ? [...tokens, body] : [body, ...tokens]).filter(Boolean).join(" ") + trail;
  };
  add(Math.max(first, 0), change.prepend ?? [], true);
  const last = pieces.findLastIndex((_, i) => splitTokens(texts[i]!).length > 0);
  add(Math.max(last, 0), change.append ?? [], false);

  const edits: TextEdit[] = [];
  const done = new Set<Node>();
  for (const [index, piece] of pieces.entries()) {
    if (piece.group && done.has(piece.group)) continue;
    const members = pieces.flatMap((p, i) => (piece.group && p.group === piece.group ? [i] : []));
    const emptied = members.length > 1 && members.some((i) => !texts[i]!.trim() && pieces[i]!.text.trim());
    if (piece.group && emptied) {
      // 빈 문자열을 더하는 식이 남지 않도록 하나로 합친다
      done.add(piece.group);
      const whole = members.map((i) => texts[i]).join("");
      const quote = piece.node.type === "StringLiteral" ? quoteOf(piece.file, piece.node) : "double";
      edits.push({ file: piece.file, start: piece.group.start, end: piece.group.end, text: printString(whole, quote) });
    } else if (texts[index] !== piece.text) {
      edits.push(literalEdit(piece.file, piece.node, texts[index]!));
    }
  }
  return edits;
}

export const newline = (file: Pick<SourceFile, "text">): string => (file.text.includes("\r\n") ? "\r\n" : "\n");

/** 객체 끝에 항목을 더한다. 줄 끝 주석과 쉼표 습관을 지킨다 */
export function appendProperty(file: SourceFile, object: Node, name: string, value: string): TextEdit[] {
  const last = (object.properties as Node[]).at(-1);
  const sample = (object.properties as Node[]).map((p) => p.value).find((v) => v?.type === "StringLiteral");
  const quote = sample ? quoteOf(file, sample) : "double";
  const key = /^[A-Za-z_$][\w$]*$/.test(name) ? name : printString(name, quote);
  const text = `${key}: ${printString(value, quote)}`;
  if (!last) return [{ file, start: object.start + 1, end: object.start + 1, text: ` ${text} ` }];
  const close = object.end - 1;
  const lineStart = file.text.lastIndexOf("\n", close - 1) + 1;
  const tail = file.text.slice(last.end, close);
  const comma = tail.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, "").includes(",");
  if (file.text.slice(lineStart, close).trim() !== "" || lineStart <= last.start) {
    return [{ file, start: last.end, end: last.end, text: `, ${text}` }];
  }
  const indentStart = file.text.lastIndexOf("\n", last.start - 1) + 1;
  const indent = /^[ \t]*/.exec(file.text.slice(indentStart))![0];
  const line: TextEdit = { file, start: lineStart, end: lineStart, text: `${indent}${text}${comma ? "," : ""}${newline(file)}` };
  if (comma) return [line];
  return [{ file, start: last.end, end: last.end, text: "," }, line];
}

/** 타입 유니언의 마지막 문자열 뒤에 하나를 더한다 */
export function appendUnionMember(file: SourceFile, members: Node[], name: string): TextEdit {
  const last = members.at(-1)!;
  const previous = members.at(-2);
  const between = previous ? file.text.slice(previous.end, last.start) : " | ";
  const separator = /^\s*\|\s*$/.test(between) ? between : " | ";
  return { file, start: last.end, end: last.end, text: separator + printString(name, quoteOf(file, last)) };
}

export function applyEdits(edits: TextEdit[]): Map<string, { before: string; after: string }> {
  const result = new Map<string, { before: string; after: string }>();
  const byFile = new Map<TextEdit["file"], TextEdit[]>();
  for (const edit of edits) byFile.set(edit.file, [...(byFile.get(edit.file) ?? []), edit]);
  for (const [file, list] of byFile) {
    let after = file.text;
    let limit = Infinity;
    for (const edit of [...list].sort((a, b) => b.start - a.start || b.end - a.end)) {
      if (edit.end > limit) throw new Error("수정 범위가 겹칩니다.");
      after = after.slice(0, edit.start) + edit.text + after.slice(edit.end);
      limit = edit.start;
    }
    if (after !== file.text) result.set(file.path, { before: file.text, after });
  }
  return result;
}
