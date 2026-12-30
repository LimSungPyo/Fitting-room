import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { styles } from "@fitting-room/catalog";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createAssistant, promptFor, readAnswer } from "../../src/main/assistant";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "fitting-room-claude-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function fakeClaude(body: string): string {
  const file = join(dir, "claude");
  writeFileSync(file, `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "2.1.0 (Claude Code)"; exit; fi\n${body}\n`);
  chmodSync(file, 0o755);
  return file;
}
const answer = (value: unknown) => JSON.stringify({ is_error: false, result: "", structured_output: value });

it("도구를 끄고 빈 폴더에서 부르고, 목록에 있는 id만 받는다", async () => {
  const reply = join(dir, "reply.json");
  writeFileSync(reply, answer({ ids: ["capsule", "없는것", "capsule", "clay"], reason: "둥근 것" }));
  const command = fakeClaude(`cat > "${dir}/prompt"; printf '%s\\n' "$@" > "${dir}/args"; pwd > "${dir}/cwd"; cat "${reply}"`);
  const assistant = createAssistant(join(dir, "work"), command);
  expect(await assistant.isAvailable()).toBe(true);
  expect(await assistant.ask("더 둥근 것", styles, { radius: 8, height: 40, fontWeight: 500, lightness: 0.5 })).toEqual({ ok: true, ids: ["capsule", "clay"], reason: "둥근 것" });
  const args = readFileSync(join(dir, "args"), "utf8").split("\n");
  expect(args[args.indexOf("--tools") + 1]).toBe("");
  expect(args).toContain("--strict-mcp-config");
  expect(args.join(" ")).not.toContain("dangerously");
  expect(readFileSync(join(dir, "cwd"), "utf8").trim()).toMatch(/\/work$/);
  expect(readFileSync(join(dir, "prompt"), "utf8")).toContain("더 둥근 것");
}, 40_000);

it("설치돼 있지 않으면 없다고 알린다", async () => {
  expect(await createAssistant(join(dir, "work"), join(dir, "nothing")).isAvailable()).toBe(false);
}, 40_000);

it("그만두면 실행 중인 것을 끝내고 조용히 넘긴다", async () => {
  const assistant = createAssistant(join(dir, "work"), fakeClaude(`touch "${dir}/started"; exec sleep 30`));
  const asking = assistant.ask("아무거나", styles, null);
  await expect.poll(() => existsSync(join(dir, "started")), { timeout: 35_000 }).toBe(true);
  assistant.cancel();
  expect(await asking).toEqual({ ok: false, message: null });
}, 40_000);

it("로그인, 한도, 알 수 없는 답을 쉬운 말로 알린다", () => {
  const failed = (result: string) => readAnswer(JSON.stringify({ is_error: true, result }), styles);
  expect(failed("Not logged in · Please run /login")).toMatchObject({ message: expect.stringContaining("로그인") });
  expect(failed("You've hit your usage limit")).toMatchObject({ message: expect.stringContaining("한도") });
  expect(readAnswer("", styles)).toMatchObject({ ok: false, message: expect.stringContaining("읽지 못했습니다") });
});

it("보내는 글에는 스타일 목록과 수치만 있고 클래스나 경로는 없다", () => {
  const prompt = promptFor("진한 것", styles, null);
  expect(prompt).not.toContain("hover:");
  expect(prompt).not.toMatch(/\/Users\/|className/);
  expect(prompt.length).toBeLessThan(20_000);
});
