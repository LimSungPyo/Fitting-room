import { describe, expect, it } from "vitest";
import { classify } from "../src/kind";
import type { ElementFeatures, RawPick } from "../src/types";

const bare: ElementFeatures = {
  role: null, inputType: null, hasHref: false, editable: false, components: [], childElements: 0,
  filled: false, bordered: false, shadow: false, radius: 0, paddingX: 0, paddingY: 0, centered: false,
};
const kindOf = (tag: string, features: Partial<ElementFeatures> = {}, size: [number, number] = [90, 44], text = "주문하기") =>
  classify({
    tag, text, rect: { x: 0, y: 0, width: size[0], height: size[1] } satisfies RawPick["rect"],
    features: { ...bare, ...features },
  });

const buttonLook = { filled: true, bordered: true, radius: 12, paddingX: 20, centered: true };

describe("종류 판별", () => {
  it.each([
    ["button 태그", "button", {}, "button"],
    ["submit 입력", "input", { inputType: "submit" }, "button"],
    ["role=button인 div", "div", { role: "button" }, "button"],
    ["버튼처럼 꾸민 링크", "a", { hasHref: true, components: ["LinkComponent"], ...buttonLook }, "button"],
    ["테두리만 있는 버튼 모양 링크", "a", { hasHref: true, ...buttonLook, filled: false }, "button"],
    ["글자 링크", "a", { hasHref: true }, "link"],
    ["글자 입력", "input", { inputType: "text", bordered: true, paddingX: 12 }, "input"],
    ["select", "select", { bordered: true }, "input"],
    ["스위치 버튼", "button", { role: "switch" }, "input"],
  ] as const)("%s", (_name, tag, features, kind) => {
    expect(kindOf(tag, { ...features } as Partial<ElementFeatures>).kind).toBe(kind);
  });

  it("작은 알약 모양 글자는 badge다", () => {
    const look = { filled: true, radius: 999, paddingX: 8 };
    expect(kindOf("span", look, [40, 20], "신상품").kind).toBe("badge");
    expect(kindOf("span", { ...look, components: ["Badge"] }, [40, 20], "신상품").kind).toBe("badge");
  });

  it("여러 요소를 담은 상자는 card다", () => {
    const look = { filled: true, radius: 12, shadow: true, paddingX: 16, childElements: 3 };
    expect(kindOf("div", look, [320, 180], "에티오피아 예가체프 200g 고소하고 향긋한 원두입니다").kind).toBe("card");
  });

  it("카드처럼 큰 링크를 button으로 보지 않는다", () => {
    const look = { hasHref: true, filled: true, bordered: true, radius: 12, paddingX: 16, childElements: 3 };
    expect(kindOf("a", look, [320, 180], "에티오피아 예가체프 200g 고소하고 향긋한 원두입니다. 자세히 보기").kind).not.toBe("button");
  });

  it.each([
    ["평범한 글자", "p", {}],
    ["배치용 div", "div", { childElements: 3 }],
    ["탭", "button", { role: "tab" }],
    ["배경 없이 여백만 있는 링크", "a", { hasHref: true, radius: 12, paddingX: 20, centered: true }],
  ] as const)("애매하면 unknown이다: %s", (_name, tag, features) => {
    const result = kindOf(tag, { ...features } as Partial<ElementFeatures>);
    expect(result.kind).toBe("unknown");
    expect(result.confidence).toBeLessThan(0.5);
  });

  it("확신은 0과 1 사이이고 근거가 많을수록 높다", () => {
    const strong = kindOf("button", { components: ["Button"] }).confidence;
    const weak = kindOf("a", { hasHref: true, ...buttonLook, filled: false }).confidence;
    expect(strong).toBeLessThanOrEqual(1);
    expect(strong).toBeGreaterThan(weak);
    expect(weak).toBeGreaterThanOrEqual(0.5);
  });
});
