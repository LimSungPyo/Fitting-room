import { cssText, getStyle, parseStyleClass } from "@fitting-room/catalog";

const END = "/* /fitting-room */";
const BLOCK = /\/\* fitting-room (fr-[\w-]+)[^*]*\*\/[\s\S]*?\/\* \/fitting-room \*\//g;

export const mentions = (text: string, name: string): boolean => new RegExp(`(?<![\\w-])${name}(?![\\w-])`).test(text);

/** 필요한 스타일을 넣고, 더는 쓰지 않는 스타일은 뺀다. 앱이 넣은 덩어리 말고는 건드리지 않는다 */
export function updateStylesheet(text: string, needed: string[], isUsed: (name: string) => boolean): string {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const present = new Set<string>();
  let next = text.replace(new RegExp(`${BLOCK.source}(\\r?\\n)?`, "g"), (all: string, name: string) => {
    if (!isUsed(name)) return "";
    present.add(name);
    return all;
  });
  for (const name of new Set(needed)) {
    if (present.has(name)) continue;
    const { id, ...options } = parseStyleClass(name)!;
    const block = [`/* fitting-room ${name}: ${getStyle(id)!.name} */`, cssText(id, options), END].join("\n").replaceAll("\n", eol);
    next += `${next === "" || next.endsWith("\n") ? "" : eol}${block}${eol}`;
  }
  return next;
}
