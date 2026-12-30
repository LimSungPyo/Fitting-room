import generated from "./css.generated.json" with { type: "json" };

export interface CssRule {
  /** ":hover" 같은 상태. 평소 모양이면 빈 문자열 */
  state: string;
  /** 움직임을 줄이도록 설정한 사용자에게만 적용한다 */
  reducedMotion?: boolean;
  css: Record<string, string>;
}

const rules = generated as unknown as Record<string, { className: string; rules: CssRule[] }>;

export function rulesOf(id: string): CssRule[] {
  const found = Object.hasOwn(rules, id) ? rules[id] : undefined;
  if (!found) throw new Error(`CSS가 없는 스타일입니다: ${id}. build:css를 실행하세요.`);
  return found.rules;
}

/** 원래 버튼의 모양이 비치지 않게 먼저 지운다. 배치에 쓰는 속성은 건드리지 않는다 */
const RESET: Record<string, string> = {
  "box-sizing": "border-box", height: "auto", "min-height": "0", border: "0 solid", "background-image": "none", "box-shadow": "none",
  "font-family": "inherit", "letter-spacing": "normal", "text-decoration-line": "none", "text-transform": "none", "text-shadow": "none",
  opacity: "1", filter: "none",
};
const BOX = /^(height|min-height|padding.*|font-size|line-height)$/;

/** all: 정의나 태그에 바로, kind: 한 종류에만, this: 쓴 자리 하나에만. 뒤로 갈수록 우선한다 */
export type StyleReach = "all" | "kind" | "this";
export interface CssOptions {
  reach?: StyleReach;
  /** 아이콘 버튼이나 크기 구분이 있는 버튼이다. 여백과 글자 크기를 건드리지 않는다 */
  fit?: boolean;
}

const LEVEL: Record<StyleReach, number> = { all: 1, kind: 2, this: 3 };

export const styleClass = (id: string, { reach = "all", fit = false }: CssOptions = {}): string =>
  `fr-${id}${reach === "all" ? "" : `-${reach}`}${fit ? "-fit" : ""}`;

/** 앱이 붙인 클래스가 아니면 null */
export function parseStyleClass(name: string): { id: string; reach: StyleReach; fit: boolean } | null {
  const found = /^fr-(.+?)(?:-(kind|this))?(-fit)?$/.exec(name);
  if (!found || !Object.hasOwn(rules, found[1]!)) return null;
  return { id: found[1]!, reach: (found[2] as StyleReach | undefined) ?? "all", fit: !!found[3] };
}

export function cssText(id: string, options: CssOptions = {}): string {
  const found = rulesOf(id);
  // 원래 모양이 ".toolbar .button:hover"처럼 적혀 있어도 이기도록 :not(#…)으로 우선순위만 올린다
  const selector = `.${styleClass(id, options)}${":not(#fr)".repeat(LEVEL[options.reach ?? "all"])}`;
  const block = (rule: CssRule, indent: string) => {
    const { state, css } = rule;
    const all = state || rule.reducedMotion ? css : { ...RESET, ...css };
    const lines = Object.entries(all).filter(([prop]) => !options.fit || !BOX.test(prop)).map(([prop, value]) => `${indent}  ${prop}: ${value};`);
    return lines.length > 0 ? [`${indent}${selector}${state} {`, ...lines, `${indent}}`] : [];
  };
  const reduced = found.filter((rule) => rule.reducedMotion).flatMap((rule) => block(rule, "  "));
  return [
    ...found.filter((rule) => !rule.reducedMotion).flatMap((rule) => block(rule, "")),
    ...(reduced.length > 0 ? ["@media (prefers-reduced-motion: reduce) {", ...reduced, "}"] : []),
  ].join("\n");
}
