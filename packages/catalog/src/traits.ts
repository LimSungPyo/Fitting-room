import { lightnessOf, type StyleTraits } from "@fitting-room/contract";
import type { CssRule } from "./css";

const px = (value: string | undefined) => Number.parseFloat(value ?? "") || 0;

interface Color {
  rgb: [number, number, number];
  alpha: number;
}

function readColor(value: string | undefined): Color | null {
  const digits = /#([0-9a-f]{3,8})\b/i.exec(value ?? "")?.[1];
  if (!digits) return null;
  const full = digits.length < 6 ? [...digits].map((c) => c + c).join("") : digits;
  const [r, g, b, a = 255] = full.match(/../g)!.map((part) => Number.parseInt(part, 16));
  return { rgb: [r!, g!, b!], alpha: a / 255 };
}

function hueOf([r, g, b]: Color["rgb"]): StyleTraits["hue"] {
  const [max, min] = [Math.max(r, g, b), Math.min(r, g, b)];
  const spread = max - min;
  // 아주 어둡거나 밝은 색은 조금만 치우쳐도 색으로 읽히지 않는다
  if (spread < 28 || spread / (max || 1) < 0.12) return "neutral";
  const raw = max === r ? ((g - b) / spread) % 6 : max === g ? (b - r) / spread + 2 : (r - g) / spread + 4;
  const degrees = (raw * 60 + 360) % 360;
  if (degrees < 14 || degrees >= 350) return "red";
  if (degrees < 42) return "orange";
  if (degrees < 70) return "yellow";
  if (degrees < 172) return "green";
  if (degrees < 238) return "blue";
  if (degrees < 285) return "purple";
  return "pink";
}

/** 조건으로 거를 때 쓰는 수치를 CSS에서 뽑는다 */
export function traitsOf(rules: CssRule[]): StyleTraits {
  const css = rules.find(({ state, reducedMotion }) => !state && !reducedMotion)!.css;
  const fontSize = px(css["font-size"]) || 16;
  const border = Math.max(px(css["border-width"]), px(css["border-left-width"]), px(css["border-bottom-width"]));
  const line = css["line-height"] ?? "1.5";
  const height = Math.round((line.endsWith("px") ? px(line) : fontSize * px(line)) + 2 * (px(css["padding-block"]) + px(css["border-width"])));
  const gradient = /gradient/.test(css["background-image"] ?? "");
  const fill = readColor(gradient ? css["background-image"] : css["background-color"]);
  const filled = gradient || (fill !== null && fill.alpha > 0);
  const text = readColor(css.color)!;
  const main = filled ? fill! : text;
  const hue = hueOf(main.rgb);
  return {
    radius: Math.min(px(css["border-radius"]), Math.round(height / 2)),
    height,
    fontWeight: px(css["font-weight"]) || 400,
    lightness: filled ? lightnessOf(fill!.rgb) : 1,
    // 흰 종이처럼 면에 색이 없으면 글자색으로 부른다
    hue: hue === "neutral" ? hueOf(text.rgb) : hue,
    look: gradient ? "gradient" : filled ? "filled" : border > 0 ? "outline" : "text",
    bordered: border > 0,
    // "0 0 0 2px"처럼 번지지 않는 고리는 그림자로 보지 않는다
    raised: (css["box-shadow"] ?? "").split(", ").some((layer) => /#/.test(layer) && !/^(inset|0 0 0 )/.test(layer)),
  };
}
