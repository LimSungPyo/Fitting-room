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

const nothing = { claude: "/없는/claude", codex: "/없는/codex" };
function fakeTool(body: string): string {
  const file = join(dir, "tool");
  writeFileSync(file, `#!/bin/sh\nif [ "$1" = "--version" ]; then echo "tool 2.1.0"; exit; fi\n${body}\n`);
  chmodSync(file, 0o755);
  return file;
}
const answer = (value: unknown) => JSON.stringify({ is_error: false, result: "", structured_output: value });

const LOOK = { radius: 8, height: 40, fontWeight: 500, lightness: 0.5 };
const PICKED = { ids: ["capsule", "없는것", "capsule", "clay"], reason: "둥근 것" };

it.each([
  ["claude", answer(PICKED)],
  ["codex", JSON.stringify(PICKED)],
] as const)("%s: 도구를 끄고 빈 폴더에서 부르고, 목록에 있는 id만 받는다", async (agent, reply) => {
  writeFileSync(join(dir, "reply"), reply);
  const command = fakeTool(`cat > "${dir}/prompt"; printf '%s\\n' "$@" > "${dir}/args"; pwd > "${dir}/cwd"; echo 진행 >&2; cat "${dir}/reply"`);
  const assistant = createAssistant(join(dir, "work"), { ...nothing, [agent]: command });
  expect(await assistant.installed()).toEqual([agent]);
  expect(await assistant.ask(agent, "더 둥근 것", styles, LOOK)).toEqual({ ok: true, ids: ["capsule", "clay"], reason: "둥근 것" });
  const args = readFileSync(join(dir, "args"), "utf8").split("\n");
  expect(args.join(" ")).not.toContain("dangerously");
  if (agent === "claude") {
    expect(args[args.indexOf("--tools") + 1]).toBe("");
    expect(args).toContain("--strict-mcp-config");
  } else {
    expect(args[args.indexOf("--sandbox") + 1]).toBe("read-only");
    expect(args).toEqual(expect.arrayContaining(["--ephemeral", "--ignore-user-config", "features.shell_tool=false", 'web_search="disabled"']));
    expect(JSON.parse(readFileSync(args[args.indexOf("--output-schema") + 1]!, "utf8"))).toMatchObject({ additionalProperties: false });
  }
  expect(readFileSync(join(dir, "cwd"), "utf8").trim()).toMatch(/\/work$/);
  expect(readFileSync(join(dir, "prompt"), "utf8")).toContain("더 둥근 것");
}, 40_000);

it("그만두면 실행 중인 것을 끝내고 조용히 넘긴다", async () => {
  const assistant = createAssistant(join(dir, "work"), { ...nothing, claude: fakeTool(`touch "${dir}/started"; exec sleep 30`) });
  expect(await createAssistant(join(dir, "work"), nothing).installed()).toEqual([]);
  const asking = assistant.ask("claude", "아무거나", styles, null);
  await expect.poll(() => existsSync(join(dir, "started")), { timeout: 35_000 }).toBe(true);
  assistant.cancel();
  expect(await asking).toEqual({ ok: false, message: null });
}, 60_000);

it("로그인, 한도, 옛 버전, 알 수 없는 답을 쉬운 말로 알린다", () => {
  const claude = (result: string) => readAnswer("claude", JSON.stringify({ is_error: true, result }), "", styles);
  const codex = (errors: string) => readAnswer("codex", "", errors, styles);
  const says = (text: string) => ({ ok: false, message: expect.stringContaining(text) });
  expect(claude("Not logged in · Please run /login")).toMatchObject(says("Claude에 로그인"));
  expect(claude("You've hit your usage limit")).toMatchObject(says("한도"));
  expect(codex("ERROR: unexpected status 401 Unauthorized: Missing bearer")).toMatchObject(says("ChatGPT에 로그인"));
  expect(codex("ERROR: You've hit your usage limit.")).toMatchObject(says("ChatGPT 사용 한도"));
  expect(codex("error: unexpected argument '--ignore-user-config' found")).toMatchObject(says("codex update"));
  expect(codex("")).toMatchObject(says("읽지 못했습니다"));
});

it("보내는 글에는 스타일 목록과 수치만 있고 클래스나 경로는 없다", () => {
  const prompt = promptFor("진한 것", styles, null);
  expect(prompt).not.toContain("hover:");
  expect(prompt).not.toMatch(/\/Users\/|className/);
  expect(prompt.length).toBeLessThan(20_000);
});
