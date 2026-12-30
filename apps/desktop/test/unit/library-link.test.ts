import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import type { PickedElement } from "@fitting-room/contract";
import { createEditor } from "@fitting-room/editor";
import { afterEach, beforeEach, expect, it } from "vitest";

const SAMPLE = join(import.meta.dirname, "../../../../examples/sample-shop");
const PAGE = "app/page.tsx";
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "fitting-room-link-"));
  cpSync(SAMPLE, dir, { recursive: true, filter: (path) => !["node_modules", ".next"].includes(basename(path)) });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it("라이브러리 링크처럼 한 단계뿐인 결과도 실제 편집기가 분석하고 적용한다", async () => {
  const source = readFileSync(join(dir, PAGE), "utf8");
  const before = source.slice(0, source.indexOf("<Link href")).split("\n");
  const location = { file: PAGE, line: before.length, column: before.at(-1)!.length + 1 };
  const picked: PickedElement = {
    tag: "a",
    text: "매장 찾기",
    className: "",
    rect: { x: 0, y: 0, width: 1, height: 1 },
    kind: "button",
    confidence: 0.8,
    chain: [{ name: "LinkComponent", location }],
  };
  const editor = createEditor();

  const analysis = await editor.analyze(dir, picked);
  expect(analysis).toMatchObject({ currentVariant: "secondary", usage: location });
  expect(analysis.scopes.map(({ scope, available, usageCount }) => [scope, available, usageCount])).toEqual([
    ["instance", true, 1],
    ["variant", true, 2],
    ["all", true, 5],
  ]);

  await editor.apply(dir, picked, "hairline", "instance");
  expect(readFileSync(join(dir, PAGE), "utf8")).toContain('className={buttonClassName("hairline")}');
  await editor.undo(dir);
  expect(readFileSync(join(dir, PAGE), "utf8")).toBe(source);
});
