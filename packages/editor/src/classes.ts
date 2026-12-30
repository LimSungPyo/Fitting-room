import { twMerge } from "tailwind-merge";

/**
 * layout: 놓이는 자리·동작이라 스타일을 바꿔도 남긴다
 * look: 모양이라 새 스타일로 갈아 끼운다
 * unknown: Tailwind 클래스가 아니어서 무엇을 하는지 알 수 없다
 */
export type ClassRole = "layout" | "look" | "unknown";

const LAYOUT_EXACT = new Set(
  `block inline hidden contents flow-root list-item table static fixed absolute relative sticky isolate visible invisible
  collapse container truncate sr-only not-sr-only group peer resize grow shrink @container`.split(/\s+/),
);
const LAYOUT_PREFIX =
  /^(m|mx|my|mt|mr|mb|ml|ms|me|w|min-w|max-w|size|flex|inline|grid|table|gap|space|basis|grow|shrink|order|col|row|auto-cols|auto-rows|justify|items|content|self|place|float|clear|isolation|inset|inset-x|inset-y|top|right|bottom|left|start|end|z|overflow|overscroll|pointer-events|select|whitespace|text-(?:left|center|right|justify|start|end|wrap|nowrap|balance|pretty|ellipsis|clip)|line-clamp|break|wrap|hyphens|touch|scroll|snap|will-change|resize|appearance|aspect|object|columns|box|list|align|field-sizing|translate|translate-x|translate-y|@container)(-|$)/;
const LOOK_EXACT = new Set(
  `border rounded shadow outline ring blur filter backdrop-filter transition underline overline line-through no-underline uppercase
  lowercase capitalize normal-case italic not-italic antialiased subpixel-antialiased ordinal slashed-zero lining-nums oldstyle-nums
  proportional-nums tabular-nums normal-nums transform grayscale invert sepia`.split(/\s+/),
);
const LOOK_PREFIX =
  /^(p|px|py|pt|pr|pb|pl|ps|pe|h|min-h|max-h|bg|text|font|leading|tracking|indent|rounded|border|outline|ring|inset-ring|inset-shadow|shadow|drop-shadow|text-shadow|opacity|transition|duration|ease|delay|animate|transform|scale|rotate|skew|origin|perspective|backdrop|blur|brightness|contrast|saturate|grayscale|invert|sepia|hue-rotate|mix-blend|mask|from|via|to|underline-offset|decoration|cursor|accent|caret|fill|stroke|divide|scheme)-/;

export function splitTokens(text: string): string[] {
  return text.split(/\s+/).filter(Boolean);
}

/** 대괄호·괄호 안의 콜론은 나누지 않는다 */
export function parseToken(token: string): { modifiers: string[]; utility: string } {
  const parts: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < token.length; i++) {
    const c = token[i];
    if (c === "[" || c === "(") depth++;
    else if (c === "]" || c === ")") depth--;
    else if (c === ":" && depth === 0) {
      parts.push(token.slice(from, i));
      from = i + 1;
    }
  }
  return { modifiers: parts, utility: token.slice(from).replace(/^!|!$/g, "").replace(/^-/, "") };
}

export function roleOf(token: string): ClassRole {
  const { modifiers, utility } = parseToken(token);
  // 자식 요소나 aria·data 상태에 거는 클래스는 버튼 고유의 기능이므로 지키고, Tailwind가 정한 변형 순서도 바뀌지 않는다
  if (modifiers.some((m) => /^(\*{1,2}|print|(group-|peer-|has-|not-|in-)?(aria|data)-.*|\[&[\s_>+~].*)$/.test(m))) {
    return "layout";
  }
  if (modifiers.some((m) => /^(before|after)$/.test(m))) return "look";
  if (/^(group|peer)\/[\w-]+$/.test(utility)) return "layout";
  // 누르거나 올릴 때 움직이는 것과 끈 상태의 클릭 차단은 자리가 아니라 상태 표현이다
  const interactive = modifiers.some((m) => /^(hover|active|focus|focus-visible|disabled|group-hover|group-active)$/.test(m));
  if (interactive && /^(translate|pointer-events)-/.test(utility)) return "look";
  if (/^(inset-ring|inset-shadow)(-|$)/.test(utility)) return "look";
  if (LAYOUT_EXACT.has(utility) || LAYOUT_PREFIX.test(utility)) return "layout";
  if (LOOK_EXACT.has(utility) || LOOK_PREFIX.test(utility)) return "look";
  return "unknown";
}

const BOX = /^(p|px|py|pt|pr|pb|pl|ps|pe|h|min-h|max-h|size)-/;

/** 상태와 상관없이 같은 CSS 속성을 다투는지 본다 */
function competes(a: string, b: string): boolean {
  if (a === b) return true;
  if (BOX.test(a) && BOX.test(b)) return true;
  return twMerge(`${a} ${b}`) === b || twMerge(`${b} ${a}`) === a;
}

/** 다른 축(size 등)이 이미 정하는 속성인지 가리는 함수를 만든다 */
export function governedBy(owners: string[]): (token: string) => boolean {
  const utilities = [...new Set(owners.map((t) => parseToken(t).utility))];
  const cache = new Map<string, boolean>();
  return (token) => {
    const { utility } = parseToken(token);
    let hit = cache.get(utility);
    if (hit === undefined) {
      hit = utilities.some((owner) => competes(utility, owner));
      cache.set(utility, hit);
    }
    return hit;
  };
}

/** 정사각형 아이콘 버튼처럼 크기가 못 박힌 경우, 여백을 넣으면 내용이 찌그러진다 */
export function fixedSizeTokens(tokens: string[]): string[] {
  const plain = tokens.filter((t) => parseToken(t).modifiers.length === 0);
  const sizes = plain.filter((t) => /^size-/.test(t));
  const square = plain.filter((t) => /^w-/.test(t) && plain.includes(`h-${t.slice(2)}`)).map((t) => `h-${t.slice(2)}`);
  return [...sizes, ...square];
}

export const unique = (tokens: string[]): string[] => [...new Set(tokens)];

export function sameSet(a: string[], b: string[]): boolean {
  const left = new Set(a);
  const right = new Set(b);
  return left.size === right.size && [...left].every((t) => right.has(t));
}
