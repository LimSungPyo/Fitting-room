import type { Hue, PickedElement, StyleItem, StyleTraits } from "@fitting-room/contract";

export type Look = NonNullable<PickedElement["look"]>;

export const COMPARISONS = ["rounder", "squarer", "bigger", "smaller", "darker", "lighter"] as const;
export type Comparison = (typeof COMPARISONS)[number];
export const OPPOSITE: Record<Comparison, Comparison> = {
  rounder: "squarer", squarer: "rounder", bigger: "smaller", smaller: "bigger", darker: "lighter", lighter: "darker",
};
export const SHAPES = ["filled", "gradient", "outline", "text", "raised"] as const;
export type Shape = (typeof SHAPES)[number];

export interface StyleFilter {
  text: string;
  comparisons: Comparison[];
  hues: Hue[];
  shapes: Shape[];
}
export const NO_FILTER: StyleFilter = { text: "", comparisons: [], hues: [], shapes: [] };

/** 비슷한 값을 "더"라고 하지 않도록 두는 틈 */
const MARGIN = { radius: 1, height: 1, lightness: 0.05 };
const AXIS: Record<Comparison, { trait: keyof typeof MARGIN; sign: 1 | -1 }> = {
  rounder: { trait: "radius", sign: 1 },
  squarer: { trait: "radius", sign: -1 },
  bigger: { trait: "height", sign: 1 },
  smaller: { trait: "height", sign: -1 },
  darker: { trait: "lightness", sign: -1 },
  lighter: { trait: "lightness", sign: 1 },
};

const hasShape = (traits: StyleTraits, shape: Shape) => (shape === "raised" ? traits.raised : traits.look === shape);

/** 지금 입혀 둔 모양. 스타일을 적용한 뒤에는 고를 때 잰 값이 옛것이라 그 스타일의 값을 쓴다 */
export function currentLook(picked: PickedElement, applied: StyleItem | undefined): Look | null {
  return applied?.traits ?? picked.look ?? null;
}

/** 같은 묶음 안에서는 하나라도, 묶음끼리는 모두 맞아야 한다. 견주는 조건이 있으면 지금과 가까운 것부터 준다 */
export function filterStyles(styles: StyleItem[], filter: StyleFilter, current: Look | null): StyleItem[] {
  const words = filter.text.toLowerCase().split(/\s+/).filter(Boolean);
  const found = styles.filter(({ name, description, tags, traits }) => {
    const text = [name, description, ...tags].join(" ").toLowerCase();
    if (!words.every((word) => text.includes(word))) return false;
    if (filter.comparisons.length + filter.hues.length + filter.shapes.length === 0) return true;
    if (!traits) return false;
    if (filter.hues.length > 0 && !filter.hues.includes(traits.hue)) return false;
    if (filter.shapes.length > 0 && !filter.shapes.some((shape) => hasShape(traits, shape))) return false;
    return filter.comparisons.every((comparison) => {
      const { trait, sign } = AXIS[comparison];
      return current !== null && (traits[trait] - current[trait]) * sign > MARGIN[trait];
    });
  });
  const first = filter.comparisons[0];
  if (!first || !current) return found;
  const { trait } = AXIS[first];
  const distance = (style: StyleItem) => Math.abs(style.traits![trait] - current[trait]);
  return found.toSorted((a, b) => distance(a) - distance(b));
}
