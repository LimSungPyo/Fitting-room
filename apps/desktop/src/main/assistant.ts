import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import type { StyleItem } from "@fitting-room/contract";
import { projectEnv, query } from "@fitting-room/runner";
import { z } from "zod";
import type { AskResult } from "../shared/ipc";
import type { Look } from "../shared/style-filter";

const TIMEOUT_MS = 60_000;
const MAX_OUTPUT = 1_000_000;

const answerSchema = { type: "object", properties: { ids: { type: "array", items: { type: "string" } }, reason: { type: "string" } }, required: ["ids", "reason"] };
const outputSchema = z.object({
  is_error: z.boolean().optional(),
  result: z.string().optional(),
  structured_output: z.object({ ids: z.array(z.string()), reason: z.string() }).optional(),
});

export interface Assistant {
  /** 이 PC에 claude가 설치돼 있는지 */
  isAvailable(): Promise<boolean>;
  ask(request: string, styles: StyleItem[], current: Look | null): Promise<AskResult>;
  cancel(): void;
}

export function promptFor(request: string, styles: StyleItem[], current: Look | null): string {
  const describe = ({ radius, height, fontWeight, lightness }: Look) => `모서리 ${radius}px, 높이 ${height}px, 글자 굵기 ${fontWeight}, 바탕 밝기 ${lightness}`;
  const list = styles.map(({ id, name, description, tags, traits }) =>
    [id, name, description, tags.join("·"), traits ? `${describe(traits)}, ${traits.hue}, ${traits.look}${traits.raised ? ", 그림자" : ""}` : ""].join(" | "),
  );
  return `버튼 스타일 목록에서 사용자가 원하는 것만 고른다.
- 잘 맞는 것부터 id를 적는다. 맞지 않는 것은 넣지 않고, 하나도 없으면 빈 배열로 둔다.
- "더 둥글게"처럼 견주는 말은 지금 버튼의 수치와 비교한다. "조금 더"면 차이가 작은 것부터 적는다.
- 바탕 밝기는 0이 검정, 1이 하양이다.
- reason은 고른 기준을 쉬운 한국어 한 문장으로, 60자 안에서 적는다. id나 영어 이름은 쓰지 않는다.

지금 버튼: ${current ? describe(current) : "알 수 없음"}

스타일 목록 (id | 이름 | 설명 | 분류 | 수치):
${list.join("\n")}

사용자가 원하는 것:
${request}`;
}

export function readAnswer(output: string, styles: StyleItem[]): AskResult {
  let parsed: z.infer<typeof outputSchema>;
  try {
    parsed = outputSchema.parse(JSON.parse(output));
  } catch {
    return { ok: false, message: "Claude의 답을 읽지 못했습니다. 다시 시도해 주세요." };
  }
  if (parsed.is_error || !parsed.structured_output) {
    const detail = parsed.result ?? "";
    if (/log ?in|authenticat|api key|401/i.test(detail)) return { ok: false, message: "Claude에 로그인되어 있지 않습니다. 터미널에서 claude를 실행해 로그인해 주세요." };
    if (/limit/i.test(detail)) return { ok: false, message: "Claude 사용 한도에 닿았습니다. 잠시 뒤에 다시 시도해 주세요." };
    return { ok: false, message: `Claude가 답하지 못했습니다. ${detail.slice(0, 200)}`.trim() };
  }
  const known = new Set(styles.map((style) => style.id));
  const { ids, reason } = parsed.structured_output;
  return { ok: true, ids: [...new Set(ids)].filter((id) => known.has(id)), reason: reason.slice(0, 200) };
}

/**
 * 이 PC에 설치된 claude를 그대로 실행한다. 로그인 정보는 읽지 않는다.
 * 빈 폴더에서 도구를 모두 끄고 불러, 프로젝트 파일을 읽거나 고칠 수 없다.
 */
export function createAssistant(workDir: string, command = "claude"): Assistant {
  let env: Promise<NodeJS.ProcessEnv> | null = null;
  let available: Promise<boolean> | null = null;
  let running: AbortController | null = null;

  const environment = () => {
    mkdirSync(workDir, { recursive: true });
    return (env ??= projectEnv(workDir, (message) => console.warn(message)));
  };
  return {
    isAvailable: () =>
      (available ??= environment().then(async (value) => /\d+\.\d+/.test(await query(command, ["--version"], { cwd: workDir, env: value, timeoutMs: 15_000 })))),
    cancel: () => running?.abort(),
    async ask(request, styles, current) {
      running?.abort();
      const turn = (running = new AbortController());
      const value = await environment();
      if (turn.signal.aborted) return { ok: false, message: null };
      const args = ["-p", "--safe-mode", "--tools", "", "--strict-mcp-config", "--no-session-persistence", "--model", "haiku", "--output-format", "json", "--json-schema", JSON.stringify(answerSchema)];
      return new Promise<AskResult>((resolve) => {
        const signal = AbortSignal.any([turn.signal, AbortSignal.timeout(TIMEOUT_MS)]);
        const child = spawn(command, args, { cwd: workDir, env: value, signal, windowsHide: true });
        let output = "";
        let problem = "";
        child.stdout.setEncoding("utf8").on("data", (text: string) => {
          if (output.length < MAX_OUTPUT) output += text;
        });
        child.stderr.setEncoding("utf8").on("data", (text: string) => {
          if (problem.length < 2000) problem += text;
        });
        child.stdin.on("error", () => {});
        child.stdin.end(promptFor(request, styles, current));
        child.once("error", (error) => {
          if (turn.signal.aborted) resolve({ ok: false, message: null });
          else if (signal.aborted) resolve({ ok: false, message: "Claude가 1분 안에 답하지 않았습니다. 다시 시도해 주세요." });
          else resolve({ ok: false, message: `Claude를 실행하지 못했습니다. ${error.message}` });
        });
        child.once("close", () => {
          if (running === turn) running = null;
          if (/unknown option/.test(problem)) resolve({ ok: false, message: "설치된 Claude Code가 오래됐습니다. 터미널에서 claude update를 실행해 주세요." });
          else resolve(readAnswer(output, styles));
        });
      });
    },
  };
}
