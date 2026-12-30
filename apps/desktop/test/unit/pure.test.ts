import type { PickedElement } from "@fitting-room/contract";
import { describe, expect, it } from "vitest";
import { isAllowedNavigation } from "../../src/main/navigation";
import { remapLine, remapPicked } from "../../src/main/remap";
import { commandForInput } from "../../src/main/shortcuts";
import type { KeyInput } from "../../src/main/shortcuts";
import { layoutTarget } from "../../src/shared/device";

describe("대상 화면 폭", () => {
  const area = { x: 320, y: 72, width: 1000, height: 600 };

  it("PC는 자리가 1280보다 좁으면 축소해 1280 폭을 지킨다", () => {
    expect(layoutTarget(area, "pc")).toEqual({ bounds: area, zoom: 1000 / 1280, cssWidth: 1280 });
    expect(layoutTarget({ ...area, width: 1600 }, "pc")).toMatchObject({ zoom: 1, cssWidth: 1600 });
  });

  it("모바일은 가운데에 놓는다", () => {
    expect(layoutTarget(area, "mobile")).toEqual({ bounds: { ...area, x: 625, width: 390 }, zoom: 1, cssWidth: 390 });
  });

  it("태블릿도 자리가 좁으면 축소한다", () => {
    expect(layoutTarget({ ...area, width: 384 }, "tablet")).toMatchObject({ zoom: 0.5, cssWidth: 768 });
  });
});

describe("이동 허용", () => {
  const project = "http://localhost:46001";
  it.each([
    ["http://localhost:46001/cart?x=1", true],
    ["http://localhost:46002/", false],
    ["https://localhost:46001/", false],
    ["http://127.0.0.1:46001/", false],
    ["http://localhost:46001@example.com/", false],
    ["blob:http://localhost:46001/1234", false],
    ["file:///etc/passwd", false],
    ["javascript:alert(1)", false],
    ["주소 아님", false],
  ])("%s → %s", (url, allowed) => {
    expect(isAllowedNavigation(url, project)).toBe(allowed);
  });
});

describe("단축키", () => {
  const key = (patch: Partial<KeyInput>): KeyInput => ({
    type: "keyDown",
    key: "",
    code: "",
    control: false,
    meta: false,
    shift: false,
    alt: false,
    ...patch,
  });

  it("되돌리기와 다시 하기를 구분한다", () => {
    expect(commandForInput(key({ key: "z", meta: true }), "darwin")).toBe("undo");
    expect(commandForInput(key({ key: "Z", meta: true, shift: true }), "darwin")).toBe("redo");
  });

  it("한글 입력 중에도 자판 위치로 알아본다", () => {
    expect(commandForInput(key({ key: "ㅐ", code: "KeyO", meta: true }), "darwin")).toBe("open-folder");
  });

  it("macOS가 아니면 Ctrl을 쓴다", () => {
    expect(commandForInput(key({ key: "p", control: true, shift: true }), "win32")).toBe("palette");
    expect(commandForInput(key({ key: "p", control: true, shift: true }), "darwin")).toBeNull();
  });

  it("다른 조합과 키를 떼는 이벤트는 넘긴다", () => {
    expect(commandForInput(key({ key: "c", meta: true }), "darwin")).toBeNull();
    expect(commandForInput(key({ key: "z", meta: true, alt: true }), "darwin")).toBeNull();
    expect(commandForInput(key({ key: "z", meta: true, type: "keyUp" }), "darwin")).toBeNull();
  });
});

describe("코드 위치 옮기기", () => {
  it("위에 줄이 늘거나 줄면 따라 옮긴다", () => {
    expect(remapLine("a\nb\nc\n", "a\nx\nb\nc\n", 3)).toBe(4);
    expect(remapLine("a\nb\nc\n", "b\nc\n", 3)).toBe(2);
    expect(remapLine("a\nb\nc\n", "a\nb\nc\nd\n", 2)).toBe(2);
  });

  it("바뀐 줄은 바뀐 자리의 같은 순서로 본다", () => {
    expect(remapLine("a\nb\nc\nd\n", "a\nB\nC\nd\n", 3)).toBe(3);
    expect(remapLine("a\nb\nc\nd\n", "x\na\nB\nd\n", 3)).toBe(3);
  });

  it("고친 파일의 위치만 바꾼다", () => {
    const picked: PickedElement = {
      tag: "button",
      text: "",
      className: "",
      rect: { x: 0, y: 0, width: 1, height: 1 },
      kind: "button",
      confidence: 1,
      chain: [
        { name: "Button", location: { file: "a.tsx", line: 2, column: 5 } },
        { name: "Page", location: { file: "b.tsx", line: 2, column: 7 } },
        { name: "Root", location: null },
      ],
    };
    const moved = remapPicked(picked, [{ file: "a.tsx", before: "1\n2\n", after: "0\n1\n2\n" }]);
    expect(moved.chain.map((item) => item.location?.line)).toEqual([3, 2, undefined]);
  });
});
