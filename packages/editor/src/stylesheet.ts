import { cssText, getStyle, parseStyleClass } from "@fitting-room/catalog";

const END = "/* /fitting-room */";
const BLOCK = /\/\* fitting-room (fr-[\w-]+)[^*]*\*\/[\s\S]*?\/\* \/fitting-room \*\//g;

/** 사용자가 조절해 새로 만든 클래스와 그 CSS */
export type Tuned = Map<string, { title: string; css: string }>;

/** 앱이 넣은 덩어리 하나를 찾는다 */
export function blockOf(text: string, name: string): { title: string; css: string } | null {
  const found = new RegExp(`/\\* fitting-room ${name}: ([^*]*?) \\*/([\\s\\S]*?)/\\* /fitting-room \\*/`).exec(text);
  return found && { title: found[1]!, css: found[2]! };
}

export const mentions = (text: string, name: string): boolean => new RegExp(`(?<![\\w-])${name}(?![\\w-])`).test(text);

/** 필요한 스타일을 넣고, 더는 쓰지 않는 스타일은 뺀다. 앱이 넣은 덩어리 말고는 건드리지 않는다 */
export function updateStylesheet(text: string, needed: string[], isUsed: (name: string) => boolean, tuned: Tuned): string {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const present = new Set<string>();
  let next = text.replace(new RegExp(`${BLOCK.source}(\\r?\\n)?`, "g"), (all: string, name: string) => {
    if (!isUsed(name) || tuned.has(name)) return "";
    present.add(name);
    return all;
  });
  for (const name of new Set(needed)) {
    if (present.has(name)) continue;
    const { id, ...options } = parseStyleClass(name)!;
    const { title, css } = tuned.get(name) ?? { title: getStyle(id)!.name, css: cssText(id, options) };
    const block = [`/* fitting-room ${name}: ${title} */`, css, END].join("\n").replaceAll("\n", eol);
    next += `${next === "" || next.endsWith("\n") ? "" : eol}${block}${eol}`;
  }
  return next;
}
