import { diffArrays } from "diff";

interface Hunk {
  start: number;
  end: number;
  lines: string[];
}

const linesOf = (text: string) => text.split(/(?<=\n)/);

function hunks(base: string[], next: string[]): Hunk[] {
  const result: Hunk[] = [];
  let at = 0;
  let open: Hunk | null = null;
  for (const { added, removed, value } of diffArrays(base, next)) {
    if (!added && !removed) {
      at += value.length;
      open = null;
      continue;
    }
    if (!open) result.push((open = { start: at, end: at, lines: [] }));
    if (added) open.lines.push(...value);
    else open.end = at += value.length;
  }
  return result;
}

const same = (a: Hunk, b: Hunk) => a.start === b.start && a.end === b.end && a.lines.join("") === b.lines.join("");
/** 맞닿기만 해도 어느 쪽이 먼저인지 알 수 없으므로 겹친 것으로 본다 */
const touches = (a: Hunk, b: Hunk) => a.start <= b.end && b.start <= a.end;

/** base를 저마다 고친 두 내용을 줄 단위로 합친다. 같은 줄을 다르게 고쳤으면 null */
export function mergeLines(base: string, ours: string, theirs: string): string | null {
  if (ours === base) return theirs;
  const lines = linesOf(base);
  const mine = hunks(lines, linesOf(ours));
  const others = hunks(lines, linesOf(theirs)).filter((hunk) => !mine.some((item) => same(item, hunk)));
  if (others.some((hunk) => mine.some((item) => touches(item, hunk)))) return null;
  let at = 0;
  let result = "";
  for (const hunk of [...mine, ...others].sort((a, b) => a.start - b.start)) {
    result += lines.slice(at, hunk.start).join("") + hunk.lines.join("");
    at = hunk.end;
  }
  return result + lines.slice(at).join("");
}
