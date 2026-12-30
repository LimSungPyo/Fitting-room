import type { OpenOptions, Runner, RunnerEvent, Session, SessionPhase } from "@fitting-room/contract";
import { randomUUID } from "node:crypto";
import { readdir, readFile, realpath } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { cancelled, RunnerError } from "./errors";
import { listeningPorts, projectEnv, type Running, start, stopTree, treeOf } from "./processes";
import { findFrontends, findPackageManager, type Frontend, isInstalled } from "./project";
import { identify, isAlive, isOurs, listRecords, removeRecord, saveRecord, type ServerRecord } from "./records";
import { Redactor } from "./redact";
import { findRunning } from "./running";
import { urlsIn, waitForWeb } from "./web";

export interface RunnerOptions {
  /** 띄운 개발 서버를 적어 두는 곳. 기본값은 ~/.fitting-room */
  dataDir?: string;
  /** 화면이 뜰 때까지 기다리는 시간 */
  readyTimeoutMs?: number;
}

export interface FittingRunner extends Runner {
  /** 앱을 끌 때 쓴다. 여는 중인 것까지 취소하고 띄운 서버를 모두 끈다 */
  closeAll(): Promise<void>;
}

interface Active {
  id: string;
  abort: AbortController;
  emit(event: RunnerEvent): void;
  opening: Promise<unknown>;
  /** 앱이 띄운 프로세스. 설치 명령이거나 개발 서버다 */
  server: ServerRecord["server"] | null;
  ready: boolean;
  closing: Promise<void> | null;
}

const TAIL_LINES = 40;

export function createRunner(options: RunnerOptions = {}): FittingRunner {
  const dataDir = path.resolve(options.dataDir ?? path.join(os.homedir(), ".fitting-room"));
  const active = new Map<string, Active>();

  async function open(dir: string, { onEvent, ask, signal }: OpenOptions): Promise<Session> {
    if (signal?.aborted) throw cancelled();
    const emit = (event: RunnerEvent) => {
      // 화면 쪽 오류 때문에 서버를 끄지 못하는 일이 없게 한다
      try {
        onEvent(event);
      } catch {}
    };
    const session: Active = {
      id: randomUUID(), abort: new AbortController(), emit, opening: Promise.resolve(), server: null, ready: false, closing: null,
    };
    const forward = () => session.abort.abort(cancelled());
    signal?.addEventListener("abort", forward, { once: true });
    active.set(session.id, session);
    const opening = launch(session, dir, ask);
    session.opening = opening.catch(() => {});
    try {
      return await opening;
    } catch (error) {
      const aborted = session.abort.signal.aborted;
      if (aborted) phase(session, "stopping");
      let failure = aborted ? cancelled() : toRunnerError(error);
      try {
        await dispose(session);
      } catch (left) {
        const note = " 띄우던 개발 서버를 끄지 못해 다음에 앱을 켤 때 다시 정리합니다.";
        emit({ type: "log", stream: "stderr", line: toRunnerError(left).detail ?? String(left) });
        failure = aborted ? cancelled(note) : new RunnerError(failure.message + note, toRunnerError(error).detail);
        phase(session, "failed", failure.message);
        throw failure;
      }
      phase(session, aborted ? "stopped" : "failed", aborted ? undefined : failure.message);
      throw failure;
    } finally {
      signal?.removeEventListener("abort", forward);
    }
  }

  async function launch(session: Active, dir: string, ask: OpenOptions["ask"]): Promise<Session> {
    const { signal } = session.abort;
    phase(session, "checking", "프론트엔드를 찾고 있습니다");
    const root = await realpath(dir).catch(() => {
      throw new RunnerError(`폴더를 찾을 수 없습니다: ${dir}`);
    });
    /** 답을 기다리는 동안 취소해도 바로 멈춘다 */
    const question: OpenOptions["ask"] = async (value) => {
      const answer = await untilAborted(ask(value), signal);
      if (answer === null) session.abort.abort(cancelled());
      signal.throwIfAborted();
      return answer;
    };

    const frontends = await findFrontends(root);
    let frontend: Frontend | undefined = frontends[0];
    if (frontends.length > 1) {
      const chosen = await question({
        type: "frontend",
        options: frontends.map(({ dir: folder, path: relative, framework }) => ({ dir: folder, path: relative, framework })),
      });
      frontend = frontends.find((item) => item.dir === chosen);
    }
    if (!frontend) {
      throw new RunnerError(
        "이 폴더에서 React 프론트엔드를 찾지 못했습니다. Next.js나 Vite를 실행하는 dev 스크립트가 package.json에 있는 폴더를 열어 주세요.",
      );
    }
    signal.throwIfAborted();

    const projectDir = frontend.dir;
    const redactor = await readSecrets(projectDir);
    const tail: string[] = [];
    const log = (stream: "stdout" | "stderr", raw: string) => {
      const line = redactor.apply(raw);
      tail.push(line);
      if (tail.length > TAIL_LINES) tail.shift();
      session.emit({ type: "log", stream, line });
    };
    log("stdout", `${frontend.framework} 프로젝트: ${projectDir}`);

    const env = await projectEnv(projectDir);
    signal.throwIfAborted();
    const running = await findRunning(projectDir, env, signal);
    if (running) {
      log("stdout", `이미 떠 있는 개발 서버에 연결합니다: ${running.url}`);
      session.ready = true;
      phase(session, "ready");
      return { id: session.id, projectDir, ...running, attached: true, notice: "이미 떠 있던 개발 서버에 연결했습니다. 닫아도 서버는 그대로 둡니다." };
    }

    phase(session, "installing", "필요한 패키지가 있는지 확인합니다");
    const manager = await findPackageManager(projectDir);
    if (!(await isInstalled(projectDir, frontend.packageName))) {
      const command = `${manager.name} install`;
      await question({ type: "install", command, dir: manager.dir });
      phase(session, "installing", "패키지를 설치하고 있습니다");
      log("stdout", `$ ${command}`);
      const code = await run(session, manager.name, ["install"], manager.dir, env, log);
      if (code !== 0) throw new RunnerError("패키지를 설치하지 못했습니다. 로그를 확인해 주세요.", tail.join("\n"));
      if (!(await isInstalled(projectDir, frontend.packageName))) {
        throw new RunnerError(`설치했지만 ${frontend.packageName} 패키지를 찾지 못했습니다. ${projectDir}에서 직접 설치한 뒤 다시 열어 주세요.`);
      }
    }

    phase(session, "starting", "개발 서버가 화면을 띄우기를 기다립니다");
    log("stdout", `$ ${manager.name} run ${frontend.script}`);
    const printed = new Set<string>();
    let busyPort: string | undefined;
    const onLine = (stream: "stdout" | "stderr", line: string) => {
      log(stream, line);
      if (session.ready) return;
      for (const url of urlsIn(line)) printed.add(url);
      busyPort ??= /port (\d+) is (?:already )?(?:in use|not available|occupied)/i.exec(line)?.[1];
    };
    const server = await launchProcess(session, manager.name, ["run", frontend.script], projectDir, env, onLine);
    let exitCode: number | null | undefined;
    void server.exited.then((code) => {
      exitCode = code;
      if (session.ready && !session.closing) {
        session.emit({ type: "exited", message: "개발 서버가 꺼졌습니다. 실행 로그를 확인한 뒤 프로젝트를 다시 열어 주세요." });
      }
    });

    const candidates = async () => {
      if (exitCode !== undefined) {
        const inUse = /EADDRINUSE|already in use/i.test(tail.join("\n"));
        throw new RunnerError(
          inUse ? "개발 서버가 쓸 포트를 다른 프로그램이 쓰고 있습니다. 그 프로그램을 끄고 다시 열어 주세요." : "개발 서버가 뜨지 못하고 꺼졌습니다. 로그를 확인해 주세요.",
          tail.join("\n"),
        );
      }
      const urls = [...printed].filter((url) => url.startsWith("http:"));
      if (process.platform === "win32") return urls;
      // 로그에는 백엔드 주소도 찍힐 수 있으므로 이 서버가 실제로 연 포트만 본다
      const ports = await listeningPorts(await treeOf(server.pid));
      return ports.flatMap((port) => [...new Set([...urls.filter((url) => new URL(url).port === String(port)), `http://localhost:${port}/`])]);
    };
    const url = await waitForWeb(candidates, options.readyTimeoutMs ?? 120_000, signal);
    if (!url) {
      const https = [...printed].some((item) => item.startsWith("https:"));
      throw new RunnerError(
        https ? "HTTPS로 뜨는 개발 서버는 아직 열 수 없습니다." : "제한 시간 안에 화면이 뜨지 않았습니다. 로그를 확인해 주세요.",
        tail.join("\n"),
      );
    }
    signal.throwIfAborted();
    const port = new URL(url).port;
    session.ready = true;
    phase(session, "ready");
    return {
      id: session.id,
      projectDir,
      url,
      pathMappings: [{ container: projectDir, project: "." }],
      attached: false,
      notice:
        busyPort && busyPort !== port
          ? `${busyPort}번 포트를 다른 프로그램이 쓰고 있어 ${port}번으로 열었습니다. 로그인이나 백엔드 연결이 안 되면 그 프로그램을 끄고 다시 열어 주세요.`
          : null,
    };
  }

  /** 띄우자마자 적어 두어야 앱이 갑자기 꺼져도 다음에 끌 수 있다 */
  async function launchProcess(
    session: Active, command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv,
    onLine: (stream: "stdout" | "stderr", line: string) => void,
  ): Promise<Running> {
    session.abort.signal.throwIfAborted();
    const running = await start(command, args, { cwd, env, onLine });
    session.server = { pid: running.pid, startedAt: "" };
    const [owner, server] = await Promise.all([identify(process.pid), identify(running.pid)]);
    session.server = server;
    await saveRecord(dataDir, { id: session.id, projectDir: cwd, owner, server });
    return running;
  }

  async function run(...args: Parameters<typeof launchProcess>): Promise<number | null> {
    const [session] = args;
    const running = await launchProcess(...args);
    const code = await untilAborted(running.exited, session.abort.signal);
    session.server = null;
    await removeRecord(dataDir, session.id);
    return code;
  }

  /** 여러 번 불러도 한 번만 끈다. 실패하면 다음 호출에서 다시 시도한다 */
  function dispose(session: Active): Promise<void> {
    return (session.closing ??= (async () => {
      try {
        if (session.server) {
          if (await isOurs(session.server)) await stopTree(session.server.pid);
          await removeRecord(dataDir, session.id);
        }
        active.delete(session.id);
      } catch (error) {
        session.closing = null;
        throw error;
      }
    })());
  }

  async function close(sessionId: string): Promise<void> {
    const session = active.get(sessionId);
    if (!session) return;
    if (!session.ready) {
      session.abort.abort(cancelled());
      await session.opening;
      if (!active.has(sessionId)) return;
    }
    phase(session, "stopping");
    try {
      await dispose(session);
    } catch (error) {
      phase(session, "failed", toRunnerError(error).message);
      throw error;
    }
    phase(session, "stopped");
  }

  async function closeAll(): Promise<void> {
    const results = await Promise.allSettled([...active.keys()].map(close));
    const failed = results.find((result) => result.status === "rejected");
    if (failed) throw failed.reason;
  }

  async function cleanupLeftovers(): Promise<{ removed: string[] }> {
    const removed: string[] = [];
    for (const record of await listRecords(dataDir)) {
      if (active.has(record.id) || (record.owner.pid !== process.pid && (await isAlive(record.owner)))) continue;
      if (await isOurs(record.server)) {
        await stopTree(record.server.pid);
        removed.push(record.projectDir);
      }
      await removeRecord(dataDir, record.id);
    }
    return { removed };
  }

  return { open, close, closeAll, cleanupLeftovers };
}

function phase(session: Active, value: SessionPhase, message?: string): void {
  session.emit({ type: "phase", phase: value, ...(message === undefined ? {} : { message }) });
}

const toRunnerError = (error: unknown): RunnerError =>
  error instanceof RunnerError ? error : new RunnerError("예상하지 못한 문제가 생겼습니다.", String(error));

function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason as Error);
    if (signal.aborted) return abort();
    signal.addEventListener("abort", abort, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

async function readSecrets(projectDir: string): Promise<Redactor> {
  const redactor = new Redactor();
  const names = (await readdir(projectDir).catch(() => [])).filter((name) => /^\.env(\.|$)/.test(name));
  for (const name of names) redactor.addEnvFile(await readFile(path.join(projectDir, name), "utf8").catch(() => ""));
  return redactor;
}
