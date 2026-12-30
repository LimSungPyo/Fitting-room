import type { ComponentKind } from "@fitting-room/contract";
import type { RawPick } from "./types";

type Scored = Exclude<ComponentKind, "unknown">;

const MIN_SCORE = 0.5;
const MIN_MARGIN = 0.15;
const INPUT_ROLES = new Set(["textbox", "searchbox", "combobox", "checkbox", "radio", "switch", "slider", "spinbutton"]);
const OTHER_ROLES = new Set(["tab", "option", "menuitem", "menuitemcheckbox", "menuitemradio", "treeitem"]);

export function classify(raw: Pick<RawPick, "tag" | "text" | "rect" | "features">): {
  kind: ComponentKind;
  confidence: number;
} {
  const { tag, text, rect, features } = raw;
  const role = features.role?.trim().toLowerCase() ?? "";
  const score: Record<Scored, number> = { button: 0, link: 0, input: 0, badge: 0, card: 0 };
  const named = (pattern: RegExp) => features.components.some((name) => pattern.test(name));
  const boxed = features.filled || features.bordered;

  // 태그와 역할
  if (tag === "button") score.button += 0.85;
  if (tag === "a") score.link += features.hasHref ? 0.6 : 0.3;
  if (tag === "textarea" || tag === "select") score.input += 0.95;
  if (tag === "input") {
    if (/^(button|submit|reset|image)$/.test(features.inputType ?? "")) score.button += 0.9;
    else score.input += 0.95;
  }
  if (tag === "article") score.card += 0.2;
  if (features.editable) score.input += 0.6;
  if (role === "button") score.button += 0.8;
  if (role === "link") score.link += 0.7;
  if (INPUT_ROLES.has(role)) {
    score.input += 0.9;
    score.button -= 0.6;
  }
  if (OTHER_ROLES.has(role)) {
    score.button -= 0.6;
    score.link -= 0.4;
  }

  // 컴포넌트 이름
  if (named(/button|btn|cta/i)) score.button += 0.3;
  if (named(/link|anchor/i)) score.link += 0.1;
  if (named(/input|textfield|textarea|select(?!ed)|checkbox/i)) score.input += 0.3;
  if (named(/badge|chip|pill|^tag$/i) || named(/[a-z]Tag$/)) score.badge += 0.45;
  if (named(/card|tile|panel/i)) score.card += 0.45;

  // 모양
  const compact = rect.height <= 72 && text.length <= 40;
  if (tag !== "button" && tag !== "input" && tag !== "select" && tag !== "textarea" && compact) {
    const look =
      (features.filled ? 0.35 : 0) +
      (features.bordered ? 0.3 : 0) +
      (features.shadow ? 0.1 : 0) +
      (features.radius >= 2 ? 0.1 : 0) +
      (features.paddingX >= 8 ? 0.15 : 0) +
      (features.centered ? 0.1 : 0) +
      (rect.height >= 28 ? 0.15 : 0);
    // 링크도 역할도 아닌 상자는 버튼처럼 생겨도 누를 수 있다는 근거가 약하다
    if (tag === "a" || role === "link") score.button += boxed ? look + 0.1 : look;
    else if (role !== "button") score.button += look * 0.4;
  }
  if (tag === "a" && !boxed && features.paddingX < 8) score.link += 0.3;

  const plain = !/^(a|button|input|select|textarea|h[1-6]|p|label)$/.test(tag) && !role;
  if (plain && boxed && text.length > 0 && text.length <= 24 && rect.height <= 32 && rect.width <= 240 && features.paddingX >= 4) {
    score.badge += 0.35 + (features.radius >= 2 ? 0.25 : 0);
  }
  if ((plain || tag === "a") && boxed && rect.height >= 56 && rect.width >= 140 && features.childElements >= 2) {
    score.card += 0.35 + (features.radius >= 4 ? 0.15 : 0) + (features.shadow ? 0.1 : 0) + (features.paddingX >= 8 ? 0.1 : 0);
    if (tag === "a" && !compact) score.link -= 0.2;
  }

  const ranked = (Object.entries(score) as [Scored, number][]).sort((a, b) => b[1] - a[1]);
  const [kind, best] = ranked[0]!;
  const margin = best - Math.max(0, ranked[1]![1]);
  const round = (value: number) => Math.round(Math.min(1, Math.max(0, value)) * 100) / 100;
  if (best < MIN_SCORE || margin < MIN_MARGIN) return { kind: "unknown", confidence: round(Math.min(best, margin, 0.49)) };
  return { kind, confidence: round(Math.min(1, best) - Math.max(0, 0.4 - margin) * 0.5) };
}
