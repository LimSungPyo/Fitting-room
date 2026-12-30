import { expect, it } from "vitest";
import { mergeLines } from "../src/merge";

const base = "a\nb\nc\nd\ne\n";

it.each([
  ["떨어진 줄", "a\nb\nc\nd\nE\n", "A\nb\nc\nd\ne\n", "A\nb\nc\nd\nE\n"],
  ["줄이 늘고 줄어듦", "0\na\nb\nc\nd\ne\n", "a\nb\nc\nd\n", "0\na\nb\nc\nd\n"],
  ["이미 같은 내용", "A\nb\nc\nd\ne\n", "A\nb\nc\nd\ne\n", "A\nb\nc\nd\ne\n"],
  ["일부만 같음", "A\nb\nc\nd\nE\n", "A\nb\nC\nd\ne\n", "A\nb\nC\nd\nE\n"],
  ["끝 줄바꿈이 없음", "A\nb\nc\nd\ne\n", "a\nb\nc\nd\ne", "A\nb\nc\nd\ne"],
])("합친다: %s", (_name, ours, theirs, expected) => {
  expect(mergeLines(base, ours, theirs)).toBe(expected);
});

it.each([
  ["같은 줄", "X\nb\nc\nd\ne\n", "A\nb\nc\nd\ne\n"],
  ["맞닿은 줄", "a\nX\nc\nd\ne\n", "A\nb\nc\nd\ne\n"],
  ["지운 줄", "c\nd\ne\n", "A\nb\nc\nd\ne\n"],
  ["같은 자리에 넣음", "a\nx\nb\nc\nd\ne\n", "a\ny\nb\nc\nd\ne\n"],
])("거절한다: %s", (_name, ours, theirs) => {
  expect(mergeLines(base, ours, theirs)).toBeNull();
});

it("CRLF를 지킨다", () => {
  expect(mergeLines("a\r\nb\r\nc\r\n", "a\r\nb\r\nC\r\n", "A\r\nb\r\nc\r\n")).toBe("A\r\nb\r\nC\r\n");
});
