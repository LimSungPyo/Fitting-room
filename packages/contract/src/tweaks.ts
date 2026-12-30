/** 사용자가 직접 조절하는 값. 길이는 px, 색은 "#rrggbb" */
export interface TweakValues {
  paddingX: number;
  /** 못 박힌 높이가 있으면 그만큼의 여백으로 바꿔 센다 */
  paddingY: number;
  fontSize: number;
  fontWeight: number;
  borderWidth: number;
  radius: number;
  borderColor: string;
  background: string;
  color: string;
}
export type TweakProp = keyof TweakValues;
export type Tweaks = Partial<TweakValues>;

/** 지금 화면에 보이는 값. 바탕이 비치면 background가 null이다 */
export type Shape = Omit<TweakValues, "background"> & { background: string | null };

export const TWEAK_PROPS = ["paddingX", "paddingY", "fontSize", "fontWeight", "borderWidth", "radius", "borderColor", "background", "color"] as const satisfies TweakProp[];

/** 이 값이면 양 끝을 완전히 둥글린다 */
export const FULL_RADIUS = 9999;

const channels = (hex: string) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)) as [number, number, number];

function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastOf(a: string, b: string): number {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y) as [number, number];
  return (high + 0.05) / (low + 0.05);
}

/** 올리고 누를 때 쓸 색. 어두운 색은 밝게, 밝은 색은 어둡게 한다 */
export function shade(hex: string, amount: number): string {
  const toward = luminance(hex) < 0.03 ? 255 : 0;
  return `#${channels(hex).map((v) => Math.round(v + (toward - v) * amount).toString(16).padStart(2, "0")).join("")}`;
}
export const HOVER_SHADE = 0.12;
export const ACTIVE_SHADE = 0.22;
