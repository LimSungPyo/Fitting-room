import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { StyleItem } from "@fitting-room/contract";
import { projectEnv, query } from "@fitting-room/runner";
import { z } from "zod";
import { AGENT_IDS, AGENTS } from "../shared/agents";
import type { AgentId } from "../shared/agents";
import type { AskResult } from "../shared/ipc";
import type { Look } from "../shared/style-filter";

const TIMEOUT_MS = 60_000;
const MAX_OUTPUT = 1_000_000;

const answerSchema = { type: "object", properties: { ids: { type: "array", items: { type: "string" } }, reason: { type: "string" } }, required: ["ids", "reason"], additionalProperties: false };
const pickedSchema = z.object({ ids: z.array(z.string()), reason: z.string() });
const claudeOutput = z.object({ is_error: z.boolean().optional(), result: z.string().optional(), structured_output: pickedSchema.optional() });

type Picked = z.infer<typeof pickedSchema>;
/** 답을 못 받았으면 도구가 남긴 말을 돌려준다 */
type Reading = { picked: Picked } | { problem: string };

interface Tool {
  args(schemaFile: string): string[];
  read(output: string, errors: string): Reading;
}

// 두 도구 모두 읽거나 고치거나 검색할 수 없게 끄고, 사용자가 붙여 둔 확장도 읽지 않게 한다
const CODEX_OFF = ["shell_tool", "view_image", "image_generation", "apps", "plugins", "hooks", "multi_agent", "goals", "browser_use", "computer_use"];
const TOOLS: Record<AgentId, Tool> = {
  claude: {
    args: () => ["-p", "--safe-mode", "--tools", "", "--strict-mcp-config", "--no-session-persistence", "--model", "haiku", "--output-format", "json", "--json-schema", JSON.stringify(answerSchema)],
    read(output, errors) {
      const parsed = parseJson(output, claudeOutput);
      if (!parsed) return { problem: errors };
      if (parsed.is_error || !parsed.structured_output) return { problem: parsed.result ?? errors };
      return { picked: parsed.structured_output };
    },
  },
  codex: {
    args: (schemaFile) => [
      "exec",
      ...["--skip-git-repo-check", "--ephemeral", "--ignore-user-config", "--ignore-rules", "--sandbox", "read-only", "--color", "never"],
      ...["-c", 'web_search="disabled"', "-c", 'model_reasoning_effort="low"'],
      ...CODEX_OFF.flatMap((feature) => ["-c", `features.${feature}=false`]),
      ...["--output-schema", schemaFile, "-"],
    ],
    read(output, errors) {
      const picked = parseJson(output, pickedSchema);
      return picked ? { picked } : { problem: errors };
    },
  },
};

function parseJson<T>(text: string, schema: z.ZodType<T>): T | null {
  try {
    return schema.parse(JSON.parse(text));
  } catch {
    return null;
  }
}

export interface Assistant {
  /** 이 PC에 설치된 에이전트 */
  installed(): Promise<AgentId[]>;
  ask(agent: AgentId, request: string, styles: StyleItem[], current: Look | null): Promise<AskResult>;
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

export function readAnswer(agent: AgentId, output: string, errors: string, styles: StyleItem[]): AskResult {
  const { name, tool } = AGENTS[agent];
  const reading = TOOLS[agent].read(output, errors);
  if ("problem" in reading) {
    const { problem } = reading;
    const failed = (message: string): AskResult => ({ ok: false, message });
    if (/unknown option|unexpected argument/i.test(problem)) return failed(`설치된 ${tool}가 오래됐습니다. 터미널에서 ${agent} update를 실행해 주세요.`);
    if (/log ?in|logged|authenticat|unauthorized|api key|\b401\b/i.test(problem)) return failed(`${name}에 로그인되어 있지 않습니다. 터미널에서 ${agent}를 실행해 로그인해 주세요.`);
    if (/limit|quota/i.test(problem)) return failed(`${name} 사용 한도에 닿았습니다. 잠시 뒤에 다시 시도해 주세요.`);
    return failed(`${name}의 답을 읽지 못했습니다. ${problem.trim().slice(-200)}`.trim());
  }
  const known = new Set(styles.map((style) => style.id));
  const { ids, reason } = reading.picked;
  return { ok: true, ids: [...new Set(ids)].filter((id) => known.has(id)), reason: reason.slice(0, 200) };
}

/**
 * 이 PC에 설치된 도구를 그대로 실행한다. 로그인 정보는 읽지 않는다.
 * 빈 폴더에서 도구를 끄고 불러, 프로젝트 파일을 읽거나 고칠 수 없다.
 */
export function createAssistant(workDir: string, commands: Record<AgentId, string>): Assistant {
  let env: Promise<NodeJS.ProcessEnv> | null = null;
  let running: AbortController | null = null;

  const environment = () => {
    mkdirSync(workDir, { recursive: true });
    return (env ??= projectEnv(workDir, (message) => console.warn(message)));
  };
  return {
    async installed() {
      const value = await environment();
      const versions = await Promise.all(AGENT_IDS.map((id) => query(commands[id], ["--version"], { cwd: workDir, env: value, timeoutMs: 15_000 })));
      return AGENT_IDS.filter((_, index) => /\d+\.\d+/.test(versions[index]!));
    },
    cancel: () => running?.abort(),
    async ask(agent, request, styles, current) {
      running?.abort();
      const turn = (running = new AbortController());
      const value = await environment();
      if (turn.signal.aborted) return { ok: false, message: null };
      const { name, tool } = AGENTS[agent];
      const schemaFile = join(workDir, "answer.schema.json");
      writeFileSync(schemaFile, JSON.stringify(answerSchema));
      return new Promise<AskResult>((resolve) => {
        const signal = AbortSignal.any([turn.signal, AbortSignal.timeout(TIMEOUT_MS)]);
        const child = spawn(commands[agent], TOOLS[agent].args(schemaFile), { cwd: workDir, env: value, signal, windowsHide: true });
        let output = "";
        let errors = "";
        child.stdout.setEncoding("utf8").on("data", (text: string) => {
          if (output.length < MAX_OUTPUT) output += text;
        });
        // 까닭은 끝에 적히므로 뒤쪽을 남긴다
        child.stderr.setEncoding("utf8").on("data", (text: string) => (errors = (errors + text).slice(-2000)));
        child.stdin.on("error", () => {});
        child.stdin.end(promptFor(request, styles, current));
        child.once("error", (error) => {
          if (turn.signal.aborted) resolve({ ok: false, message: null });
          else if (signal.aborted) resolve({ ok: false, message: `${name}가 1분 안에 답하지 않았습니다. 다시 시도해 주세요.` });
          else resolve({ ok: false, message: `${tool}를 실행하지 못했습니다. ${error.message}` });
        });
        child.once("close", () => {
          if (running === turn) running = null;
          resolve(readAnswer(agent, output, errors, styles));
        });
      });
    },
  };
}
