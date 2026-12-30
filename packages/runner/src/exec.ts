import { type ChildProcess, spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { cancelled, RunnerError } from "./errors";

export interface ExecOptions {
  cwd?: string;
  signal?: AbortSignal;
  onLine?: (stream: "stdout" | "stderr", line: string) => void;
}

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
}

// Finder에서 연 Electron 앱의 PATH에는 docker가 있는 폴더가 빠져 있다
const EXTRA_PATHS = [
  "/usr/local/bin",
  "/opt/homebrew/bin",
  path.join(os.homedir(), ".docker/bin"),
  "/Applications/Docker.app/Contents/Resources/bin",
];

export function childEnv(cwd: string | undefined, base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(base)) {
    // 앱을 띄운 셸의 설정이 남의 저장소나 다른 compose 파일을 가리키게 두지 않는다
    if (/^COMPOSE_/.test(key) || /^GIT_(DIR|WORK_TREE|INDEX_FILE|COMMON_DIR|PREFIX|OBJECT_DIRECTORY)$/.test(key)) continue;
    env[key] = value;
  }
  env.PATH = [...(base.PATH ?? "").split(path.delimiter), ...EXTRA_PATHS].filter(Boolean).join(path.delimiter);
  // git status가 원본의 index를 새로 쓰지 않게 한다
  env.GIT_OPTIONAL_LOCKS = "0";
  env.LC_ALL = "C";
  // compose 파일의 ${PWD}가 앱의 폴더가 아니라 worktree를 가리키게 한다
  if (cwd) env.PWD = cwd;
  return env;
}

const KILL_AFTER_MS = 10_000;
const hasGroups = process.platform !== "win32";

/**
 * docker는 실제 일을 docker-compose 같은 자식 프로세스에 맡긴다. docker만 죽이면 자식이 살아남아
 * 출력 파이프를 쥔 채 끝나지 않거나, 정리한 뒤에 자원을 다시 만든다. 그래서 프로세스 그룹 전체에 보낸다.
 */
function killTree(child: ChildProcess, signal: NodeJS.Signals): void {
  if (!hasGroups || !child.pid) {
    child.kill(signal);
    return;
  }
  try {
    process.kill(-child.pid, signal);
  } catch {
    // 이미 모두 끝났다
  }
}

/** 종료 코드가 0이 아니어도 돌려준다. 실행 파일이 없거나 취소됐을 때만 던진다 */
export function exec(command: string, args: string[], options: ExecOptions = {}): Promise<ExecResult> {
  const { cwd, signal, onLine } = options;
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(cancelled());
    const child = spawn(command, args, {
      cwd,
      env: childEnv(cwd),
      stdio: ["ignore", "pipe", "pipe"],
      detached: hasGroups,
    });
    const output = { stdout: "", stderr: "" };
    for (const stream of ["stdout", "stderr"] as const) {
      if (onLine) {
        createInterface({ input: child[stream] }).on("line", (line) => {
          output[stream] = `${output[stream]}${line}\n`.slice(-20_000);
          onLine(stream, line);
        });
      } else {
        child[stream].setEncoding("utf8").on("data", (chunk: string) => (output[stream] += chunk));
      }
    }
    let killTimer: NodeJS.Timeout | undefined;
    const abort = () => {
      killTree(child, "SIGTERM");
      killTimer = setTimeout(() => killTree(child, "SIGKILL"), KILL_AFTER_MS);
    };
    signal?.addEventListener("abort", abort, { once: true });
    const finish = () => {
      clearTimeout(killTimer);
      signal?.removeEventListener("abort", abort);
    };
    child.on("error", (error: NodeJS.ErrnoException) => {
      finish();
      reject(
        error.code === "ENOENT"
          ? new RunnerError(`${command} 명령을 찾을 수 없습니다. 설치되어 있는지 확인해 주세요.`, error.message)
          : error,
      );
    });
    child.on("close", (code) => {
      finish();
      if (signal?.aborted) reject(cancelled());
      else resolve({ code: code ?? 1, ...output });
    });
  });
}

/** 실패하면 message를 담은 RunnerError를 던지고, 성공하면 stdout을 돌려준다 */
export async function execOk(
  command: string,
  args: string[],
  message: string,
  options: ExecOptions = {},
): Promise<string> {
  const result = await exec(command, args, options);
  if (result.code !== 0) throw new RunnerError(message, (result.stderr || result.stdout).trim());
  return result.stdout;
}

export const lines = (text: string) => text.split("\n").map((line) => line.trim()).filter(Boolean);
