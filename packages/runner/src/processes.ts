import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { stripVTControlCharacters } from "node:util";
import { RunnerError } from "./errors";

const isWindows = process.platform === "win32";

/** 짧은 조회 명령의 출력. 명령이 없거나, 실패하거나, 늦으면 있는 만큼만 돌려준다 */
export function query(
  command: string,
  args: string[],
  { cwd, env, timeoutMs = 5_000 }: { cwd?: string; env?: NodeJS.ProcessEnv; timeoutMs?: number } = {},
): Promise<string> {
  return new Promise((resolve) => {
    // 대화형 셸이 앱을 띄운 터미널을 붙잡지 않게 떼어 놓는다
    const child = spawn(command, args, { cwd, env, stdio: ["ignore", "pipe", "ignore"], detached: !isWindows, windowsHide: true });
    let output = "";
    const finish = () => {
      clearTimeout(timer);
      child.stdout.destroy();
      resolve(output);
    };
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      finish();
    }, timeoutMs);
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => (output += chunk));
    child.on("error", finish);
    child.on("close", finish);
  });
}

// 앱 자신을 띄운 도구가 남긴 설정이다. 넘기면 프로젝트가 평소와 다른 포트나 모드로 뜬다
const APP_ONLY = /^(PORT|HOST|NODE_ENV|INIT_CWD|FORCE_COLOR|npm_.*|ELECTRON_.*|FITTING_ROOM_.*)$/;

// 플러그인이 많은 셸은 켜지는 데 1초가 넘고, 컴퓨터가 바쁘면 몇 배로 늘어난다
const SHELL_TIMEOUT_MS = 30_000;

/** Finder에서 연 앱의 PATH에는 nvm 등으로 설치한 node가 없으므로, 사용자의 셸이 쓰는 PATH를 가져온다 */
export async function projectEnv(cwd: string, warn: (message: string) => void, base: NodeJS.ProcessEnv = process.env): Promise<NodeJS.ProcessEnv> {
  const env = Object.fromEntries(Object.entries(base).filter(([key]) => !APP_ONLY.test(key)));
  if (!isWindows && base.SHELL) {
    const output = await query(base.SHELL, ["-ilc", 'printf "\\n<fr>%s</fr>" "$PATH"'], { cwd, env, timeoutMs: SHELL_TIMEOUT_MS });
    const path = /<fr>(.+)<\/fr>/.exec(output)?.[1];
    if (path) env.PATH = path;
    else warn(`${base.SHELL}에서 PATH를 가져오지 못했습니다. node나 패키지 매니저를 찾지 못할 수 있습니다.`);
  }
  return { ...env, PWD: cwd, NO_COLOR: "1", BROWSER: "none", npm_config_verify_deps_before_run: "false", pnpm_config_verify_deps_before_run: "false" };
}

export interface Running {
  pid: number;
  /** 끝나면 종료 코드로 이행한다. 거절하지 않는다 */
  exited: Promise<number | null>;
}

export async function start(
  command: string,
  args: string[],
  { cwd, env, onLine }: { cwd: string; env: NodeJS.ProcessEnv; onLine(stream: "stdout" | "stderr", line: string): void },
): Promise<Running> {
  const child = spawn(command, args, {
    cwd,
    env,
    // Vite는 표준 입력이 닫히면 스스로 꺼진다. 열어 두면 앱이 갑자기 죽었을 때도 함께 꺼진다
    stdio: ["pipe", "pipe", "pipe"],
    detached: !isWindows,
    shell: isWindows,
    windowsHide: true,
  });
  child.stdin.on("error", () => {});
  for (const stream of ["stdout", "stderr"] as const) {
    createInterface({ input: child[stream] }).on("line", (line) => onLine(stream, stripVTControlCharacters(line)));
  }
  const exited = new Promise<number | null>((resolve) => child.once("close", resolve));
  await new Promise<void>((resolve, reject) => {
    child.once("spawn", resolve);
    child.once("error", (error: NodeJS.ErrnoException) =>
      reject(
        error.code === "ENOENT"
          ? new RunnerError(`${command} 명령을 찾을 수 없습니다. 설치되어 있는지 확인해 주세요.`, error.message)
          : error,
      ),
    );
  });
  return { pid: child.pid!, exited };
}

/** pid가 이끄는 그룹과 그 자손. 패키지 매니저는 실제 서버를 여러 단계 아래에서 띄운다 */
export async function treeOf(pid: number): Promise<number[]> {
  const rows = (await query("ps", ["-axo", "pid=,ppid=,pgid=,stat="])).split("\n").flatMap((line) => {
    const [id, parent, group, state] = line.trim().split(/\s+/);
    return id && !state?.startsWith("Z") ? [{ id: Number(id), parent: Number(parent), group: Number(group) }] : [];
  });
  const found = new Set(rows.filter((row) => row.id === pid || row.group === pid).map((row) => row.id));
  for (let size = -1; size !== found.size; ) {
    size = found.size;
    for (const row of rows) if (found.has(row.parent)) found.add(row.id);
  }
  return [...found];
}

function send(pids: Iterable<number>, signal: NodeJS.Signals | 0): number[] {
  return [...pids].filter((pid) => {
    try {
      process.kill(pid, signal);
      return true;
    } catch {
      return false;
    }
  });
}

/** 다 꺼진 것을 확인하고 끝난다 */
export async function stopTree(pid: number, graceMs = 5_000): Promise<void> {
  if (isWindows) {
    await query("taskkill", ["/pid", String(pid), "/T", "/F"]);
    return;
  }
  // 부모가 먼저 죽으면 자손을 더 찾을 수 없으므로 처음 본 것을 끝까지 기억한다
  const seen = new Set(await treeOf(pid));
  const deadline = Date.now() + graceMs;
  send(seen, "SIGTERM");
  while (send(seen, 0).length > 0) {
    if (Date.now() > deadline + 3_000) throw new RunnerError("개발 서버를 끄지 못했습니다.", `남은 프로세스: ${send(seen, 0).join(", ")}`);
    if (Date.now() > deadline) {
      for (const id of await treeOf(pid)) seen.add(id);
      send(seen, "SIGKILL");
    }
    await sleep(50);
  }
}

/** 살아 있는 프로세스의 시작 시각. 없으면 null. pid는 재사용되므로 함께 비교한다 */
export async function startedAt(pid: number): Promise<string | null> {
  if (send([pid], 0).length === 0) return null;
  if (isWindows) return "unknown";
  return (await query("ps", ["-o", "lstart=", "-p", String(pid)], { env: { ...process.env, LC_ALL: "C" } })).trim() || null;
}

/** lsof -F 출력을 프로세스별로 묶는다 */
export function parseLsof(output: string): Map<number, string[]> {
  const result = new Map<number, string[]>();
  let names: string[] = [];
  for (const line of output.split("\n")) {
    if (line.startsWith("p")) result.set(Number(line.slice(1)), (names = []));
    else if (line.startsWith("n")) names.push(line.slice(1));
  }
  return result;
}

/** localhost로 열 수 있는 포트만 고른다 */
const portsOf = (names: string[]) => [
  ...new Set(names.flatMap((name) => Number(/^(?:\*|127\.0\.0\.1|\[::1\]|\[::\]|0\.0\.0\.0):(\d+)$/.exec(name)?.[1]) || [])),
];

export async function listeningPorts(pids: number[]): Promise<number[]> {
  if (pids.length === 0) return [];
  const output = await query("lsof", ["-nP", "-a", "-p", pids.join(","), "-iTCP", "-sTCP:LISTEN", "-Fpn"]);
  return portsOf([...parseLsof(output).values()].flat());
}

/** 포트를 열고 있는 프로세스마다 도는 폴더와 포트 */
export async function servingFolders(): Promise<{ folder: string; ports: number[] }[]> {
  const listeners = parseLsof(await query("lsof", ["-nP", "-iTCP", "-sTCP:LISTEN", "-Fpn"]));
  if (listeners.size === 0) return [];
  const folders = parseLsof(await query("lsof", ["-a", "-d", "cwd", "-p", [...listeners.keys()].join(","), "-Fpn"]));
  return [...folders].flatMap(([pid, [folder]]) => (folder ? [{ folder, ports: portsOf(listeners.get(pid)!) }] : []));
}
