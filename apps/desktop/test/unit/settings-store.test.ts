import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SettingsStore } from "../../src/main/settings-store";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "fitting-room-settings-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it("저장한 설정과 최근 프로젝트를 다시 읽는다", () => {
  const store = new SettingsStore(dir);
  store.update({ device: "mobile" });
  store.addRecent(dir);
  store.addRecent("/없는/폴더");
  store.addRecent(dir);
  const again = new SettingsStore(dir);
  expect(again.settings.device).toBe("mobile");
  expect(again.recents.map(({ dir: path, missing }) => [path, missing])).toEqual([
    [dir, false],
    ["/없는/폴더", true],
  ]);
});

it("최근 프로젝트는 10개까지만 남긴다", () => {
  const store = new SettingsStore(dir);
  for (let index = 0; index < 12; index += 1) store.addRecent(`/p${index}`);
  expect(store.recents).toHaveLength(10);
  expect(store.recents[0]?.dir).toBe("/p11");
});

it("깨진 파일은 따로 두고 기본값으로 시작한다", () => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  writeFileSync(join(dir, "settings.json"), "{ 깨짐");
  expect(new SettingsStore(dir).settings.device).toBe("pc");
  expect(existsSync(join(dir, "settings.json.broken"))).toBe(true);
});

it.each([
  ["0.2.0", undefined, { on: false, agent: null, agreed: [] }],
  ["0.3.0에서 켠", true, { on: true, agent: null, agreed: ["claude"] }],
  ["0.3.0에서 끈", false, { on: false, agent: null, agreed: [] }],
])("%s 설정 파일을 이어서 쓴다", (_, before, after) => {
  new SettingsStore(dir).update({ device: "mobile" });
  const file = join(dir, "settings.json");
  const saved = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify({ ...saved, settings: { ...saved.settings, assistant: before } }));
  expect(new SettingsStore(dir).settings).toMatchObject({ device: "mobile", assistant: after });
});
