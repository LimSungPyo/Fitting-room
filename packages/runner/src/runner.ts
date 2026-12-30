import type { Runner, RunnerEvent, Session, SessionPhase } from "@fitting-room/contract";
import { randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  checkDocker, compose, composeArgs, type ComposeTarget, listSessionResources, removeSessionResources,
} from "./docker";
import { cancelled, RunnerError } from "./errors";
import { exec, lines } from "./exec";
import {
  addWorktree, copyComposeInputs, copyPrivate, exists, hasUncommittedChanges, inspectRepository, isFile, removeWorktree,
} from "./git";
import { imageNames, planBuilds, removeOldImages, runBuilds } from "./images";
import { isInside, type PathContext, realish } from "./paths";
import { findFreePorts, type PortRange } from "./ports";
import {
  activeSessions, createRecord, isAlive, listRecords, processStartedAt, readRecord, removeRecord, sessionDir,
  type SessionRecord,
} from "./records";
import { Redactor } from "./redact";
import { type ComposeConfig, countPorts, toPathMappings, transformCompose, type TransformResult } from "./transform";
import { findCandidates, waitForWeb } from "./web";

export interface RunnerOptions {
  /** 세션 기록과 worktree를 두는 곳. 기본값은 ~/.fitting-room */
  dataDir?: string;
  /** 호스트 포트를 이 범위에서만 고른다. 없으면 운영체제가 주는 빈 포트를 쓴다 */
  portRange?: PortRange;
  /** 웹 화면이 뜰 때까지 기다리는 시간 */
  readyTimeoutMs?: number;
}

export interface FittingRunner extends Runner {
  /** 앱을 끌 때 쓴다. open이 끝나지 않아 아직 세션 id를 모르는 것까지 취소하고 정리한다 */
  closeAll(): Promise<void>;
}

interface Active {
  record: SessionRecord;
  abort: AbortController;
  emit: (event: RunnerEvent) => void;
  opening: Promise<unknown>;
  closing?: Promise<void>;
  logs?: { stop: AbortController; done: Promise<unknown> };
}

const worktreeOf = (directory: string) => path.join(directory, "worktree");
const composeFileOf = (directory: string) => path.join(directory, "compose.json");

export function createRunner(options: RunnerOptions = {}): FittingRunner {
  const requestedDataDir = path.resolve(options.dataDir ?? path.join(os.homedir(), ".fitting-room"));
  const active = new Map<string, Active>();
  let dataDirReady: Promise<string> | undefined;
  // compose와 git은 심볼릭 링크를 푼 경로를 내므로 처음부터 푼 경로로 맞춘다
  const getDataDir = () =>
    (dataDirReady ??= mkdir(requestedDataDir, { recursive: true, mode: 0o700 }).then(() => realish(requestedDataDir)));

  async function open(
    dir: string,
    onEvent: (event: RunnerEvent) => void,
    signal?: AbortSignal,
  ): Promise<Session> {
    if (signal?.aborted) throw cancelled();
    const id = randomBytes(6).toString("hex");
    const redactor = new Redactor();
    const emit = (event: RunnerEvent) => {
      // 화면 쪽 오류 때문에 정리가 멈추지 않게 한다
      try {
        onEvent(event);
      } catch {}
    };
    const session: Active = {
      record: {
        id,
        projectName: `fitting-room-${id}`,
        originalDir: path.resolve(dir),
        gitCommonDir: "",
        owner: { pid: process.pid, startedAt: "" },
      },
      abort: new AbortController(),
      emit,
      opening: Promise.resolve(),
    };
    const forwardAbort = () => session.abort.abort();
    signal?.addEventListener("abort", forwardAbort, { once: true });
    active.set(id, session);
    activeSessions.add(id);
    const started = start(session, redactor);
    session.opening = started.catch(() => {});
    try {
      return await started;
    } catch (error) {
      const wasCancelled = session.abort.signal.aborted;
      let note = "";
      if (wasCancelled) phase(emit, "stopping");
      try {
        await dispose(session);
      } catch (cleanupError) {
        note = " 만들던 자원을 다 지우지 못해 다음에 앱을 켤 때 다시 정리합니다.";
        emit({ type: "log", stream: "stderr", line: describe(cleanupError, redactor).message });
      }
      const { message, detail } = describe(error, redactor);
      const failure = wasCancelled ? cancelled(note) : new RunnerError(message + note, detail);
      if (wasCancelled && !note) phase(emit, "stopped");
      else phase(emit, "failed", failure.message);
      throw failure;
    } finally {
      signal?.removeEventListener("abort", forwardAbort);
    }
  }

  async function start(session: Active, redactor: Redactor): Promise<Session> {
    const { record, emit } = session;
    const { signal } = session.abort;
    const log = (stream: "stdout" | "stderr", line: string) =>
      emit({ type: "log", stream, line: redactor.apply(line) });
    const notify = (line: string) => log("stdout", line);

    phase(emit, "checking");
    const dataDir = await getDataDir();
    const repository = await inspectRepository(record.originalDir);
    if (isInside(repository.root, dataDir)) {
      throw new RunnerError("앱의 데이터 폴더가 원본 저장소 안에 있어 열 수 없습니다. 데이터 폴더를 바꿔 주세요.");
    }
    await checkDocker(signal);
    record.gitCommonDir = repository.commonDir;
    record.owner.startedAt = (await processStartedAt(process.pid)) ?? "";
    signal.throwIfAborted();
    await createRecord(dataDir, record);

    phase(emit, "creating-worktree");
    const directory = sessionDir(dataDir, record.id);
    const worktreeRoot = worktreeOf(directory);
    await addWorktree(repository, worktreeRoot, signal);
    const projectDir = path.join(worktreeRoot, repository.subdir);
    if (!(await exists(projectDir))) {
      throw new RunnerError("아직 커밋하지 않은 폴더입니다. 먼저 커밋한 뒤 열어 주세요.");
    }
    const paths: PathContext = {
      originalRoot: repository.root,
      gitCommonDir: repository.commonDir,
      worktreeRoot,
      dataDir,
    };
    const copiedFiles = await copyComposeInputs(path.join(repository.root, repository.subdir), projectDir);
    redactor.addEnvFile(await readFile(path.join(projectDir, ".env"), "utf8").catch(() => ""));
    const target: ComposeTarget = { projectName: record.projectName, projectDir, file: composeFileOf(directory) };
    const config = await readConfig(target, paths, directory, copiedFiles, redactor, signal);
    for (const service of Object.values(config.services ?? {})) {
      redactor.addEntries(service.environment);
      redactor.addEntries(service.build?.args);
    }

    const names = imageNames(path.join(repository.root, repository.subdir));
    const usedPorts = new Set<number>();
    const prepare = async (): Promise<TransformResult> => {
      const ports = await findFreePorts(countPorts(config), options.portRange, usedPorts);
      ports.forEach((port) => usedPorts.add(port));
      return transformCompose(config, {
        sessionId: record.id,
        projectName: record.projectName,
        imageRepository: names.repository,
        projectLabel: names.projectLabel,
        paths,
        ports,
      });
    };
    const save = (result: TransformResult) =>
      writeFile(target.file, JSON.stringify(result.compose, null, 2), { mode: 0o600 });

    let result = await prepare();
    await prepareBindSources(result.bindSources, paths, copiedFiles);
    for (const outside of result.outsideBinds) {
      notify(`저장소 밖의 폴더를 그대로 연결합니다. 컨테이너가 이 폴더에 쓸 수 있습니다: ${outside}`);
    }
    const services = Object.values(result.compose.services);
    const originalHasUncommittedChanges = await hasUncommittedChanges(repository, worktreeRoot, [
      projectDir,
      ...result.bindSources,
      ...services.flatMap((service) => (service.build?.context ? [service.build.context] : [])),
    ]);

    phase(emit, "building");
    const plans = await planBuilds(result.compose.services, { worktreeRoot, copiedFiles });
    await save(result);
    signal.throwIfAborted();
    if (plans.length === 0) notify("바뀐 것이 없어 지난번에 만든 이미지를 다시 씁니다.");
    const cacheNotice = await runBuilds(target, plans, record.id, { signal, onLine: log });
    if (cacheNotice) notify(cacheNotice);
    const usedImages = new Set(services.flatMap((service) => (service.image ? [service.image] : [])));
    await removeOldImages(names.repository, names.projectLabel, usedImages);

    phase(emit, "starting");
    for (let attempt = 1; ; attempt++) {
      try {
        await compose(target, ["up", "--detach", "--no-build"], "컨테이너를 시작하지 못했습니다.", { signal, onLine: log });
        break;
      } catch (error) {
        const detail = error instanceof RunnerError ? (error.detail ?? "") : "";
        if (attempt >= 3 || !/port is already allocated|address already in use|ports are not available/i.test(detail)) throw error;
        // 빈 포트를 고른 뒤 다른 프로그램이 먼저 가져간 경우
        await compose(target, ["down", "--volumes", "--remove-orphans"], "컨테이너를 정리하지 못했습니다.", { signal });
        result = await prepare();
        await save(result);
      }
    }
    session.logs = followLogs(target, log);
    const web = await waitForWeb(findCandidates(result.compose.services), {
      timeoutMs: options.readyTimeoutMs ?? 300_000,
      signal,
      runningServices: async () =>
        new Set(
          lines(
            await compose(target, ["ps", "--services", "--status=running"], "컨테이너 상태를 읽지 못했습니다.", { signal }),
          ),
        ),
    });
    signal.throwIfAborted();
    phase(emit, "ready");
    return {
      id: record.id,
      originalDir: record.originalDir,
      projectDir,
      url: web.url,
      pathMappings: toPathMappings(result.compose.services[web.service], projectDir, worktreeRoot),
      originalHasUncommittedChanges,
    };
  }

  /** 여러 번 불러도 한 번만 정리한다. 실패하면 다음 호출에서 다시 시도한다 */
  function dispose(session: Active): Promise<void> {
    return (session.closing ??= (async () => {
      const { id } = session.record;
      try {
        session.logs?.stop.abort();
        await session.logs?.done;
        const dataDir = await getDataDir();
        if (await readRecord(dataDir, id)) await removeSession(dataDir, session.record);
        active.delete(id);
      } catch (error) {
        delete session.closing;
        throw error;
      } finally {
        // 정리에 실패했으면 cleanupLeftovers가 이어서 지울 수 있게 놓아 준다
        activeSessions.delete(id);
      }
    })());
  }

  async function close(sessionId: string): Promise<void> {
    const session = active.get(sessionId);
    if (!session) {
      const dataDir = await getDataDir();
      const record = await readRecord(dataDir, sessionId);
      if (record && !(await isAlive(record))) await removeSession(dataDir, record);
      return;
    }
    if (!session.abort.signal.aborted) session.abort.abort();
    await session.opening;
    if (session.closing) return session.closing;
    phase(session.emit, "stopping");
    try {
      await dispose(session);
    } catch (error) {
      const failure = describe(error, new Redactor());
      phase(session.emit, "failed", failure.message);
      throw failure;
    }
    phase(session.emit, "stopped");
  }

  async function closeAll(): Promise<void> {
    const results = await Promise.allSettled([...active.keys()].map(close));
    const failed = results.find((result) => result.status === "rejected");
    if (failed) throw failed.reason;
  }

  async function cleanupLeftovers(): Promise<{ removed: string[] }> {
    const dataDir = await getDataDir();
    const removed: string[] = [];
    const dead: SessionRecord[] = [];
    for (const record of await listRecords(dataDir)) if (!(await isAlive(record))) dead.push(record);
    if (dead.length === 0) return { removed };
    await checkDocker();
    const failures: string[] = [];
    for (const record of dead) {
      try {
        await stopSurvivors(sessionDir(dataDir, record.id));
        const resources = await listSessionResources(record.id);
        const worktree = worktreeOf(sessionDir(dataDir, record.id));
        if (await exists(worktree)) resources.push(`worktree ${worktree}`);
        await removeSession(dataDir, record);
        active.delete(record.id);
        removed.push(...resources);
      } catch (error) {
        failures.push(`${record.id}: ${describe(error, new Redactor()).message}`);
      }
    }
    if (failures.length > 0) throw new RunnerError("이전에 남은 자원을 모두 정리하지 못했습니다.", failures.join("\n"));
    return { removed };
  }

  return { open, close, closeAll, cleanupLeftovers };
}

function phase(emit: (event: RunnerEvent) => void, value: SessionPhase, message?: string): void {
  emit({ type: "phase", phase: value, ...(message === undefined ? {} : { message }) });
}

function describe(error: unknown, redactor: Redactor): RunnerError {
  if (error instanceof RunnerError) {
    return new RunnerError(redactor.apply(error.message), error.detail && redactor.apply(error.detail));
  }
  return new RunnerError("예상하지 못한 문제가 생겼습니다.", redactor.apply(String(error)));
}

async function removeSession(dataDir: string, record: SessionRecord): Promise<void> {
  const directory = sessionDir(dataDir, record.id);
  const file = composeFileOf(directory);
  if (await isFile(file)) {
    const projectDir = worktreeOf(directory);
    const cwd = (await exists(projectDir)) ? projectDir : directory;
    // 실패해도 아래에서 라벨로 다시 찾아 지우고, 그래도 남으면 거기서 오류를 낸다
    await exec(
      "docker",
      composeArgs({ projectName: record.projectName, projectDir: cwd, file }, "down", "--volumes", "--remove-orphans", "--timeout=5"),
      { cwd },
    );
  }
  await removeSessionResources(record.id);
  await removeWorktree(record.gitCommonDir, worktreeOf(directory));
  await removeRecord(dataDir, record.id);
}

/** 앱만 강제 종료되면 docker compose는 살아남아 정리 뒤에 자원을 다시 만들 수 있다 */
async function stopSurvivors(directory: string): Promise<void> {
  if (process.platform === "win32") return;
  const find = async () => {
    const list = await exec("ps", ["-axww", "-o", "pid=,command="]);
    return lines(list.stdout).flatMap((line) => {
      const [, pid, command = ""] = /^(\d+)\s+(.*)$/.exec(line) ?? [];
      const ours = /docker/.test(command) && command.includes(`--file=${composeFileOf(directory)}`);
      return ours ? [Number(pid)] : [];
    });
  };
  for (const signal of ["SIGTERM", "SIGTERM", "SIGKILL"] as const) {
    const pids = await find();
    if (pids.length === 0) return;
    for (const pid of pids) {
      try {
        process.kill(pid, signal);
      } catch {}
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
}

const MISSING_FILE = /(?:open|stat) (.+?): no such file or directory/;

/** compose가 읽는 git 제외 파일을 채워 가며 설정을 읽는다 */
async function readConfig(
  target: ComposeTarget,
  paths: PathContext,
  directory: string,
  copiedFiles: string[],
  redactor: Redactor,
  signal: AbortSignal,
): Promise<ComposeConfig> {
  const args = (...flags: string[]) => [
    "compose", `--project-name=${target.projectName}`, "config", "--format=json", ...flags,
  ];
  const run = (...flags: string[]) => exec("docker", args(...flags), { cwd: target.projectDir, signal });
  const fill = async (missing: string): Promise<boolean> => {
    if (!isInside(directory, missing)) return false;
    const source = path.resolve(paths.originalRoot, path.relative(paths.worktreeRoot, missing));
    if (!(await copyPrivate(source, missing))) return false;
    copiedFiles.push(missing);
    redactor.addEnvFile(await readFile(missing, "utf8"));
    return true;
  };

  for (let attempt = 0; attempt < 30; attempt++) {
    // required: false인 env_file은 없어도 오류가 나지 않으므로 목록에서 먼저 찾는다
    const raw = await run("--no-interpolate");
    if (raw.code === 0) for (const file of envFiles(JSON.parse(raw.stdout) as ComposeConfig)) await fill(file);
    const result = await run();
    if (result.code === 0) return JSON.parse(result.stdout) as ComposeConfig;
    const missing = MISSING_FILE.exec(result.stderr)?.[1];
    if (!missing || !(await fill(missing))) {
      throw new RunnerError(
        missing ? `compose가 읽는 파일이 없습니다: ${missing}` : "compose 파일을 읽지 못했습니다. 내용을 확인해 주세요.",
        redactor.apply(result.stderr.trim()),
      );
    }
  }
  throw new RunnerError("compose가 읽는 파일이 너무 많이 빠져 있습니다.");
}

function envFiles(config: ComposeConfig): string[] {
  return Object.values(config.services ?? {}).flatMap((service) =>
    [service.env_file ?? []].flat().flatMap((entry) => {
      const file = typeof entry === "string" ? entry : (entry as { path?: string }).path;
      return file && path.isAbsolute(file) && !file.includes("${") ? [file] : [];
    }),
  );
}

/** git에 없는 연결 원본을 채운다. 파일은 복사하고, 폴더는 원본 데이터를 건드리지 않게 빈 폴더로 둔다 */
async function prepareBindSources(sources: string[], paths: PathContext, copiedFiles: string[]): Promise<void> {
  for (const source of sources) {
    if (await exists(source)) continue;
    const original = path.join(paths.originalRoot, path.relative(paths.worktreeRoot, source));
    if (await copyPrivate(original, source)) copiedFiles.push(source);
    else await mkdir(source, { recursive: true });
  }
}

function followLogs(target: ComposeTarget, log: (stream: "stdout" | "stderr", line: string) => void): Active["logs"] {
  const stop = new AbortController();
  const done = exec("docker", composeArgs(target, "logs", "--follow", "--no-color"), {
    cwd: target.projectDir,
    signal: stop.signal,
    onLine: log,
  }).catch(() => {});
  return { stop, done };
}
