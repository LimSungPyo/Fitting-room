import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { FULL_RADIUS } from "@fitting-room/contract";
import type { ApplyScope, PickedElement, RunnerEvent, RunnerQuestion, Session, Shape, TweakProp, Tweaks } from "@fitting-room/contract";
import type {
  AppEvent,
  AppState,
  AskResult,
  CloseDecision,
  CloseReason,
  LayoutSettings,
  DeviceId,
  LogLine,
  Notice,
  ProjectState,
} from "../shared/ipc";
import { isAsking } from "../shared/agents";
import type { AgentId, AssistantSettings } from "../shared/agents";
import { currentLook } from "../shared/style-filter";
import type { RecoveryStore } from "./recovery-store";
import { remapPicked } from "./remap";
import type { Picker, Services } from "./services";
import type { SettingsStore } from "./settings-store";

const MAX_LOG_LINES = 5000;
const LOG_FLUSH_MS = 50;
const SHUTDOWN_LIMIT_MS = 60_000;
/** 고친 코드가 화면에 나타나기를 기다리는 시간. Docker에서 파일을 훑어보는 방식이면 몇 초 걸린다 */
const SETTLE_MS = 10_000;
const SETTLE_EVERY_MS = 200;
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** 대상 화면을 다루는 데 필요한 만큼만 뽑은 모양. 테스트에서는 Electron 없이 바꿔 끼운다. */
export interface TargetPort {
  load(url: string, sessionId: string): void;
  unload(): void;
  reload(): void;
  focus(): void;
  focusApp(): void;
  evaluate(code: string): Promise<unknown>;
}

type StorePort = Pick<SettingsStore, "settings" | "recents" | "update" | "addRecent" | "removeRecent">;

type RecoveryPort = Pick<RecoveryStore, "save" | "read" | "remove" | "list">;

// 포커스된 요소의 가운데 좌표. 키보드로 요소를 고를 때 쓴다.
const FOCUSED_POINT = `(() => {
  const element = document.activeElement;
  if (!element || element === document.body || element === document.documentElement) return null;
  const rect = element.getBoundingClientRect();
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
})()`;

const isAbort = (error: unknown): boolean => error instanceof Error && error.name === "AbortError";

const messageOf = (error: unknown): string =>
  error instanceof Error && error.message ? error.message : "알 수 없는 오류가 났습니다.";

const NOT_LOCATED = "원본 위치를 찾지 못했습니다. 화면을 새로 고친 뒤 다시 골라 주세요.";

/**
 * 편집기에는 확인된 위치만 넘긴다. 정의나 쓴 자리를 모르면 null이다.
 * 더 바깥쪽을 모르면 거기서 끊는다. 건너뛰면 엉뚱한 바깥 요소를 쓴 자리로 볼 수 있다.
 */
function locatedChain(picked: PickedElement): PickedElement | null {
  const unknown = picked.chain.findIndex((item) => item.location === null);
  if (picked.chain.length === 0 || unknown === 0 || unknown === 1) return null;
  return unknown < 0 ? picked : { ...picked, chain: picked.chain.slice(0, unknown) };
}

/** 조절한 값이 모두 화면에 나타났는지. 화면 배율에 따라 1px까지 다르게 재질 수 있다 */
function isShown(shape: Shape, tweaks: Tweaks, slack = 0): boolean {
  return (Object.keys(tweaks) as TweakProp[]).every((prop) => {
    const [seen, wanted] = [shape[prop], tweaks[prop]!];
    // 버튼 높이의 절반을 넘는 둥글기는 모두 똑같이 보인다
    if (prop === "radius") return seen === wanted || seen === FULL_RADIUS;
    return seen === wanted || (typeof seen === "number" && Math.abs(seen - Number(wanted)) <= slack);
  });
}

const EMPTY_SESSION_STATE = {
  target: { loading: false, error: null },
  selecting: false,
  selection: null,
  highlighted: null,
  applied: null,
  busy: null,
  changes: [],
  canUndo: false,
  canRedo: false,
} satisfies Partial<AppState>;

export class SessionController {
  readonly #services: Services;
  readonly #target: TargetPort;
  readonly #store: StorePort;
  readonly #recovery: RecoveryPort;
  readonly #emit: (event: AppEvent) => void;

  #state: AppState;
  #session: Session | null = null;
  #recoveryId = randomUUID();
  #picker: Picker | null = null;
  #opening: Promise<void> | null = null;
  #abort: AbortController | null = null;
  #answerPrompt: ((decision: CloseDecision) => void) | null = null;
  #confirming = false;
  #answerQuestion: ((answer: string | null) => void) | null = null;
  #cleanup: Promise<void> = Promise.resolve();
  #editing: Promise<void> | null = null;
  #shuttingDown = false;
  #undoDepth = 0;
  #redoDepth = 0;
  #pickToken = 0;
  #analysisToken = 0;
  #settleToken = 0;
  /** 코드에는 적었지만 화면에 아직 나타나지 않은 값 */
  #unsettled: Tweaks = {};
  #highlightToken = 0;

  #logs: LogLine[] = [];
  #pendingLogs: LogLine[] = [];
  #logTimer: ReturnType<typeof setTimeout> | null = null;
  #nextId = 1;

  constructor(
    services: Services,
    target: TargetPort,
    store: StorePort,
    recovery: RecoveryPort,
    emit: (event: AppEvent) => void,
  ) {
    this.#services = services;
    this.#target = target;
    this.#store = store;
    this.#recovery = recovery;
    this.#emit = emit;
    this.#state = {
      project: null,
      ...EMPTY_SESSION_STATE,
      closePrompt: null,
      recents: store.recents,
      recoveries: recovery.list(),
      settings: store.settings,
      shutdown: null,
    };
  }

  get state(): AppState {
    return this.#state;
  }

  get logs(): LogLine[] {
    return this.#logs;
  }

  // ── 시작과 종료 ─────────────────────────────────────
  start(): void {
    this.#cleanup = this.#services.runner.cleanupLeftovers().then(
      ({ removed }) => {
        if (removed.length > 0) {
          this.notify("info", `지난번에 남은 개발 서버 ${removed.length}개를 껐습니다.`);
        }
      },
      (error: unknown) => {
        this.notify("error", `지난번에 남은 개발 서버를 끄지 못했습니다. ${messageOf(error)}`);
      },
    );
  }

  /**
   * 정리가 끝나면 true. 실패하거나 제한 시간을 넘기면 이유를 상태에 남기고 false.
   * 변경을 둘지는 confirmClose로 먼저 묻고 부른다.
   */
  async shutdown(limitMs = SHUTDOWN_LIMIT_MS): Promise<boolean> {
    this.#shuttingDown = true;
    this.#services.assistant.cancel();
    if (this.#session || this.#opening) {
      const message = this.#opening ? "시작하던 작업을 멈추고 정리하고 있습니다. 끝나면 앱이 꺼집니다." : null;
      this.#set({ shutdown: { status: "cleaning", message } });
    }
    this.#abort?.abort();
    this.answerQuestion(null);
    this.#dropRecovery();
    const clean = async () => {
      await this.#cleanup;
      await this.#opening;
      await this.#closeSession();
      // 여는 도중 실패해 앱이 모르는 세션까지 정리한다.
      await this.#services.runner.closeAll();
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const limit = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error("개발 서버를 끄는 데 너무 오래 걸립니다.")), limitMs);
    });
    try {
      await Promise.race([clean(), limit]);
      return true;
    } catch (error) {
      this.#set({ shutdown: { status: "failed", message: messageOf(error) } });
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  // ── 프로젝트 ────────────────────────────────────────
  async open(dir: string): Promise<void> {
    if (this.#shuttingDown) return;
    if (this.#opening) {
      this.notify("info", "다른 프로젝트를 여는 중입니다. 끝난 뒤 다시 열어 주세요.");
      return;
    }
    // 물을 것이 없으면 기다리지 않는다. 기다리는 틈에 온 취소나 종료를 놓치지 않기 위해서다.
    if (this.#session) {
      if (!(await this.confirmClose("open")) || this.#opening || this.#shuttingDown) return;
    }
    this.#abort = new AbortController();
    this.#opening = this.#open(dir, this.#abort.signal).finally(() => {
      this.#opening = null;
      this.#abort = null;
    });
    await this.#opening;
  }

  async retryOpen(): Promise<void> {
    const project = this.#state.project;
    if (project?.phase === "failed") await this.open(project.dir);
  }

  async closeProject(): Promise<void> {
    if (this.#opening) {
      this.#abort?.abort();
      this.answerQuestion(null);
      this.#setProject({ phase: "stopping", message: null });
      await this.#opening;
      return;
    }
    if (!(await this.confirmClose("close")) || this.#opening || this.#shuttingDown) return;
    try {
      await this.#closeSession();
      this.#set({ project: null });
    } catch (error) {
      this.#failProject(error, "정리하지 못했습니다.");
    }
  }

  removeRecent(dir: string): void {
    this.#store.removeRecent(dir);
    this.#set({ recents: this.#store.recents });
  }

  async #open(dir: string, signal: AbortSignal): Promise<void> {
    try {
      await this.#closeSession();
    } catch (error) {
      this.#failProject(error, "이전 프로젝트를 정리하지 못했습니다.");
      return;
    }
    this.#resetLogs();
    this.#set({
      ...EMPTY_SESSION_STATE,
      project: {
        name: basename(dir),
        dir,
        phase: "checking",
        failedPhase: null,
        message: null,
        url: null,
        question: null,
        notice: null,
      },
    });
    try {
      await this.#cleanup;
      signal.throwIfAborted();
      const onEvent = (event: RunnerEvent) => this.#onRunnerEvent(event, signal);
      const session = await this.#services.runner.open(dir, { onEvent, signal, ask: (question) => this.#ask(question) });
      this.#session = session;
      this.#recoveryId = randomUUID();
      if (signal.aborted) {
        // 중단이 다 열린 순간과 겹치면 세션이 그대로 올 수 있다.
        await this.#closeSession();
        this.#set({ project: null });
        return;
      }
      const url = new URL(session.url);
      if (!/^https?:$/.test(url.protocol) || !LOOPBACK_HOSTS.has(url.hostname)) {
        throw new Error(`이 컴퓨터의 주소가 아니라서 열지 않았습니다: ${session.url}`);
      }
      this.#picker = this.#services.createPicker({
        evaluate: (code) => this.#target.evaluate(code),
        url: session.url,
        pathMappings: session.pathMappings,
        readSource: (file) => readFile(join(session.projectDir, file), "utf8"),
      });
      // 여러 개 중에 고른 것이면 다음에는 그 폴더를 바로 연다
      this.#store.addRecent(session.projectDir);
      this.#target.load(session.url, session.id);
      this.#set({ recents: this.#store.recents });
      this.#setProject({
        name: basename(session.projectDir),
        dir: session.projectDir,
        phase: "ready",
        message: null,
        url: session.url,
        notice: session.notice,
      });
    } catch (error) {
      if (signal.aborted && !this.#session) {
        this.#set({ project: null });
        if (!isAbort(error)) this.notify("error", `취소한 뒤 다 정리하지 못했습니다. ${messageOf(error)}`);
        return;
      }
      this.#logDetail(error);
      this.#failProject(error);
    }
  }

  async #closeSession(): Promise<void> {
    await this.#editing;
    const session = this.#session;
    if (!session) return;
    this.#dropRecovery();
    this.#pickToken += 1;
    this.#analysisToken += 1;
    this.#setProject({ phase: "stopping", message: null });
    this.#target.unload();
    this.#picker = null;
    this.#undoDepth = 0;
    this.#redoDepth = 0;
    this.#set(EMPTY_SESSION_STATE);
    // 다시 열었을 때 지난 기록으로 되돌리지 않게 한다. 폴더가 사라졌으면 잊을 것도 없다.
    await this.#services.editor.forget(session.projectDir).catch(() => undefined);
    await this.#services.runner.close(session.id);
    // 실패하면 세션을 남겨 두어 다음 시도나 종료 때 다시 닫는다.
    this.#session = null;
  }

  #onRunnerEvent(event: RunnerEvent, signal: AbortSignal): void {
    if (event.type === "log") {
      this.#addLog(event.stream, event.line);
      return;
    }
    if (event.type === "exited") {
      this.notify("error", event.message);
      return;
    }
    // 취소하다 정리에 실패해도 open()은 AbortError로 끝나므로 이유는 여기서만 알 수 있다.
    if (event.phase === "failed" && signal.aborted && event.message) this.notify("error", event.message);
    // 준비 완료, 실패, 정리 끝은 open()과 close()의 결과로 판단한다. 이벤트가 먼저 와도 화면을 바꾸지 않는다.
    if (["ready", "failed", "stopped"].includes(event.phase) || signal.aborted) return;
    this.#setProject({ phase: event.phase, message: event.message ?? null });
  }

  /** 화면에는 짧은 이유만 보여 주고, 명령의 원래 출력은 로그에 남긴다. */
  #logDetail(error: unknown): void {
    const detail = error instanceof Error && "detail" in error ? error.detail : undefined;
    if (typeof detail !== "string") return;
    const known = new Set(this.#logs.map((item) => item.line));
    for (const line of detail.split(/\r?\n/)) if (line && !known.has(line)) this.#addLog("stderr", line);
  }

  #ask(question: RunnerQuestion): Promise<string | null> {
    return new Promise((resolve) => {
      this.#answerQuestion = resolve;
      this.#setProject({ question });
    });
  }

  answerQuestion(answer: string | null): void {
    const resolve = this.#answerQuestion;
    if (!resolve) return;
    this.#answerQuestion = null;
    this.#setProject({ question: null });
    resolve(answer);
  }

  #failProject(error: unknown, prefix = ""): void {
    const phase = this.#state.project?.phase ?? "checking";
    this.#setProject({
      phase: "failed",
      failedPhase: phase,
      message: `${prefix} ${messageOf(error)}`.trim(),
    });
  }

  // ── 변경 보호 ───────────────────────────────────────
  /** 되돌리지 않은 변경이 있으면 묻는다. 닫아도 되면 true */
  async confirmClose(reason: CloseReason): Promise<boolean> {
    if (this.#confirming) return false;
    this.#confirming = true;
    try {
      await this.#editing;
      const fileCount = await this.#countChanged();
      if (fileCount === 0) return true;
      // 대상 페이지가 멈춰 있어도 닫을 수 있어야 하므로 페이지의 답은 기다리지 않는다.
      void this.setSelecting(false);
      const decision = await new Promise<CloseDecision>((resolve) => {
        this.#answerPrompt = resolve;
        this.#set({ closePrompt: { reason, fileCount, reverting: false } });
        this.#target.focusApp();
      });
      if (decision !== "revert") return decision === "keep";
      this.#set({ closePrompt: { reason, fileCount, reverting: true } });
      return await this.#revertAll();
    } finally {
      this.#answerPrompt = null;
      this.#confirming = false;
      if (this.#state.closePrompt) this.#set({ closePrompt: null });
    }
  }

  answerClosePrompt(decision: CloseDecision): void {
    this.#answerPrompt?.(decision);
    this.#answerPrompt = null;
  }

  /** 다 되돌렸으면 true. 못 하면 이유를 알리고 false */
  async #revertAll(): Promise<boolean> {
    const session = this.#session;
    if (!session) return true;
    const { editor } = this.#services;
    try {
      await editor.revert(session.projectDir, await editor.edits(session.projectDir));
      return true;
    } catch (error) {
      this.notify("error", `되돌리지 못했습니다. ${messageOf(error)}`);
      return false;
    }
  }

  // ── 복구 ────────────────────────────────────────────
  async revertRecovery(id: string): Promise<void> {
    if (!this.#state.recoveries.some((recovery) => recovery.id === id)) return;
    try {
      const { name, projectDir, edits } = this.#recovery.read(id);
      const files = await this.#services.editor.revert(projectDir, edits);
      this.discardRecovery(id);
      this.notify("info", `${name}에서 앱이 바꾼 코드를 되돌렸습니다. 파일 ${files.length}개`);
    } catch (error) {
      this.notify("error", `되돌리지 못했습니다. ${messageOf(error)}`);
    }
  }

  discardRecovery(id: string): void {
    if (!this.#state.recoveries.some((recovery) => recovery.id === id)) return;
    try {
      this.#recovery.remove(id);
      this.#set({ recoveries: this.#state.recoveries.filter((recovery) => recovery.id !== id) });
    } catch (error) {
      this.notify("error", `지난 변경 기록을 지우지 못했습니다. ${messageOf(error)}`);
    }
  }

  /** 앱이 갑자기 꺼져도 다음 실행 때 되돌릴 수 있게 남긴다. */
  async #keepRecovery({ projectDir }: Session): Promise<void> {
    try {
      const edits = await this.#services.editor.edits(projectDir);
      if (edits.length === 0) this.#recovery.remove(this.#recoveryId);
      else this.#recovery.save(this.#recoveryId, { name: basename(projectDir), projectDir, savedAt: Date.now(), edits });
    } catch (error) {
      this.notify("error", `앱이 갑자기 꺼질 때를 대비한 기록을 남기지 못했습니다. ${messageOf(error)}`);
    }
  }

  /** 사용자가 두거나 되돌리기로 한 뒤에 부른다. */
  #dropRecovery(): void {
    try {
      this.#recovery.remove(this.#recoveryId);
    } catch (error) {
      console.warn("변경 기록을 지우지 못했습니다.", error);
    }
  }

  async #countChanged(): Promise<number> {
    const session = this.#session;
    if (!session || this.#state.project?.phase !== "ready") return 0;
    try {
      return (await this.#services.editor.changes(session.projectDir)).length;
    } catch {
      // 비교하지 못했다고 묻지 않고 닫으면 안 된다. 적용한 적이 있으면 변경이 있다고 본다.
      return this.#state.changes.length || this.#undoDepth;
    }
  }

  // ── 선택 ────────────────────────────────────────────
  async setSelecting(on: boolean): Promise<void> {
    const picker = this.#picker;
    if (!picker || on === this.#state.selecting) return;
    const token = (this.#pickToken += 1);
    if (!on) {
      this.#set({ selecting: false });
      await picker.cancel().catch(() => undefined);
      return;
    }
    void this.setHighlight(null);
    this.#set({ selecting: true });
    this.#target.focus();
    // 고를 때까지 끝나지 않으므로 기다리지 않는다. 기다리면 IPC 응답도 그만큼 늦어진다.
    void picker.pick().then(
      (picked) => {
        if (token !== this.#pickToken) return;
        this.#set({ selecting: false });
        if (picked) void this.#select(picked);
      },
      (error: unknown) => {
        if (token !== this.#pickToken) return;
        this.#set({ selecting: false });
        this.notify("error", `요소를 고르지 못했습니다. ${messageOf(error)}`);
      },
    );
  }

  // ── 세부 조절 ───────────────────────────────────────
  async previewTweaks(tweaks: Tweaks | null): Promise<void> {
    const worn = { ...this.#unsettled, ...tweaks };
    await this.#picker?.preview(Object.keys(worn).length > 0 ? worn : null).catch(() => undefined);
  }

  /** 코드에 적은 값이 화면에 나타나기를 더는 기다리지 않는다. */
  #dropTweaks(): void {
    this.#settleToken += 1;
    this.#unsettled = {};
    void this.previewTweaks(null);
  }

  async adjust(tweaks: Tweaks, scope: ApplyScope): Promise<void> {
    // 키보드로 이어서 조절하면 앞의 것이 끝나기 전에 온다. 버리면 화면과 코드가 어긋난다.
    while (this.#editing) await this.#editing;
    const { selection } = this.#state;
    const option = selection?.analysis?.scopes.find((item) => item.scope === scope);
    const picked = selection && locatedChain(selection.picked);
    if (!picked || !option) return;
    const locked = (Object.keys(tweaks) as TweakProp[]).map((prop) => option.locked?.[prop]).find(Boolean);
    if (!option.available || locked) {
      this.notify("error", locked ?? option.reason ?? "조절할 수 없는 요소입니다.");
      return this.previewTweaks(null);
    }
    let changed = false;
    await this.#edit("apply", async (session) => {
      const { files } = await this.#services.editor.adjust(session.projectDir, picked, tweaks, scope);
      changed = files.length > 0;
      if (!changed) return files;
      this.#undoDepth += 1;
      this.#redoDepth = 0;
      // 모든 버튼을 바꿔도 위험을 알리는 버튼은 빠지므로, 고른 버튼에는 나타나지 않을 수 있다.
      const { usage } = selection.analysis!;
      const included = !usage || option.usages.some((at) => at.file === usage.file && at.line === usage.line && at.column === usage.column);
      if (included) {
        this.#unsettled = { ...this.#unsettled, ...tweaks };
        const now = this.#state.selection;
        if (now?.picked.shape) this.#set({ selection: { ...now, picked: { ...now.picked, shape: { ...now.picked.shape, ...tweaks } } } });
      }
      this.#set({ applied: null });
      this.notify("info", `세부 조절을 적용했습니다. 파일 ${files.length}개`);
      return files;
    });
    await this.previewTweaks(null);
    if (changed) void this.#settle();
  }

  /**
   * 고친 코드가 화면에 나타날 때까지 고른 요소를 다시 잰다.
   * 조절한 값은 나타날 때까지 미리보기로 덮어 두어, 잠깐 옛 모양으로 돌아가 보이지 않게 한다.
   */
  async #settle(): Promise<void> {
    const token = (this.#settleToken += 1);
    const picker = this.#picker;
    const until = Date.now() + SETTLE_MS;
    while (picker) {
      const measured = await picker.measure().catch(() => null);
      if (token !== this.#settleToken) return;
      const waiting = Object.keys(this.#unsettled).length > 0;
      const late = Date.now() > until;
      const arrived = measured !== null && isShown(measured.shape, this.#unsettled);
      let kept = this.#unsettled;
      if (waiting && (arrived || late)) {
        const close = measured !== null && isShown(measured.shape, kept, 1);
        if (!close) kept = {};
        this.#unsettled = {};
        void this.previewTweaks(null);
        if (measured && !close) this.notify("info", "코드에는 적었지만 화면에는 아직 그대로입니다. 다른 스타일이 덮어쓰고 있을 수 있습니다.");
      }
      const { selection } = this.#state;
      if (selection && (measured || late)) {
        const next = measured ? { ...measured, shape: { ...measured.shape, ...kept } } : { shape: undefined };
        const picked = { ...selection.picked, ...next } as PickedElement;
        if (JSON.stringify(picked) !== JSON.stringify(selection.picked)) this.#set({ selection: { ...selection, picked } });
      }
      if (late || (waiting && arrived)) return;
      await new Promise((resolve) => setTimeout(resolve, SETTLE_EVERY_MS));
    }
  }

  /** 선택 모드에서 Enter를 누르면 마우스 대신 포커스된 요소를 고른다. */
  async pickFocused(): Promise<void> {
    const picker = this.#picker;
    if (!picker || !this.#state.selecting) return;
    const token = this.#pickToken;
    try {
      const point = (await this.#target.evaluate(FOCUSED_POINT)) as { x: number; y: number } | null;
      const picked = point && (await picker.identify(point));
      if (token !== this.#pickToken) return;
      if (!picked) {
        this.notify("info", "Tab으로 요소에 초점을 옮긴 뒤 Enter를 눌러 주세요.");
        return;
      }
      await this.setSelecting(false);
      await this.#select(picked);
    } catch (error) {
      this.notify("error", `요소를 고르지 못했습니다. ${messageOf(error)}`);
    }
  }

  async clearSelection(): Promise<void> {
    void this.setHighlight(null);
    this.#dropTweaks();
    this.#analysisToken += 1;
    this.#set({ selection: null, applied: null });
  }

  async setHighlight(scope: ApplyScope | null): Promise<void> {
    const picker = this.#picker;
    if (!picker || (scope === null && this.#state.highlighted === null)) return;
    const token = (this.#highlightToken += 1);
    const option = this.#state.selection?.analysis?.scopes.find((item) => item.scope === scope);
    try {
      if (!option) this.#set({ highlighted: null });
      const count = option ? await picker.highlight(option.usages) : await picker.clearHighlight();
      if (typeof count === "number" && token === this.#highlightToken) this.#set({ highlighted: count });
    } catch (error) {
      if (!option || token !== this.#highlightToken) return;
      this.#set({ highlighted: null });
      this.notify("error", `사용된 곳을 표시하지 못했습니다. ${messageOf(error)}`);
    }
  }

  async #select(picked: PickedElement): Promise<void> {
    this.#dropTweaks();
    this.#set({ selection: { id: this.#nextId++, picked, analysis: null, error: null }, applied: null });
    this.#target.focusApp();
    await this.#analyze();
  }

  async #analyze(): Promise<void> {
    const session = this.#session;
    const { selection } = this.#state;
    if (!session || !selection) return;
    const { id, picked } = selection;
    const token = (this.#analysisToken += 1);
    const known = locatedChain(picked);
    if (!known) {
      this.#set({ selection: { id, picked, analysis: null, error: NOT_LOCATED } });
      return;
    }
    try {
      const analysis = await this.#services.editor.analyze(session.projectDir, known);
      // 분석하는 동안 화면에서 다시 잰 모양을 옛것으로 덮지 않는다.
      if (token === this.#analysisToken) this.#set({ selection: { id, picked: this.#state.selection!.picked, analysis, error: null } });
    } catch (error) {
      if (token !== this.#analysisToken) return;
      this.#set({ selection: { id, picked, analysis: null, error: `코드를 분석하지 못했습니다. ${messageOf(error)}` } });
    }
  }

  // ── 편집 ────────────────────────────────────────────
  async apply(styleId: string, scope: ApplyScope): Promise<void> {
    const selection = this.#state.selection;
    const option = selection?.analysis?.scopes.find((item) => item.scope === scope);
    const style = this.#services.styles.find((item) => item.id === styleId);
    const picked = selection && locatedChain(selection.picked);
    if (!picked || !option) return;
    if (!option.available || !style) {
      this.notify("error", option.reason ?? "적용할 수 없는 스타일입니다.");
      return;
    }
    this.#dropTweaks();
    await this.#edit("apply", async (session) => {
      const { editor } = this.#services;
      const result = await editor.apply(session.projectDir, picked, styleId, scope);
      this.#undoDepth += 1;
      this.#redoDepth = 0;
      this.#set({ applied: { styleId, scope } });
      this.notify("info", `‘${style.name}’ 스타일을 적용했습니다. 파일 ${result.files.length}개`);
      return result.files;
    });
    void this.#settle();
  }

  setAgent(agent: AgentId): void {
    this.#updateAssistant({ agent });
  }

  setAssistant({ agent, on }: { agent: AgentId; on: boolean }): void {
    const { agreed } = this.#store.settings.assistant;
    this.#updateAssistant({ on, ...(on ? { agreed: [...new Set([...agreed, agent])] } : {}) });
  }

  #updateAssistant(patch: Partial<AssistantSettings>): void {
    // 에이전트를 바꾸거나 끄면 묻고 있던 답은 쓸모가 없다
    this.#services.assistant.cancel();
    this.#store.update({ assistant: { ...this.#store.settings.assistant, ...patch } });
    this.#set({ settings: this.#store.settings });
  }

  async askStyles({ agent, request }: { agent: AgentId; request: string }): Promise<AskResult> {
    const { selection, applied, settings } = this.#state;
    if (!isAsking(agent, settings.assistant) || !selection) return { ok: false, message: null };
    const { styles, assistant } = this.#services;
    const current = currentLook(selection.picked, styles.find((style) => style.id === applied?.styleId));
    return assistant.ask(agent, request, styles.filter((style) => style.kind === selection.picked.kind), current);
  }

  async undo(): Promise<void> {
    if (!this.#state.canUndo) return;
    this.#dropTweaks();
    await this.#edit("undo", async (session) => {
      const result = await this.#services.editor.undo(session.projectDir);
      this.#undoDepth = result ? this.#undoDepth - 1 : 0;
      if (result) this.#redoDepth += 1;
      this.#set({ applied: null });
      this.notify("info", result ? "되돌렸습니다." : "되돌릴 변경이 없습니다.");
      return result?.files ?? [];
    });
    void this.#settle();
  }

  async redo(): Promise<void> {
    if (!this.#state.canRedo) return;
    this.#dropTweaks();
    await this.#edit("redo", async (session) => {
      const result = await this.#services.editor.redo(session.projectDir);
      this.#redoDepth = result ? this.#redoDepth - 1 : 0;
      if (result) this.#undoDepth += 1;
      this.#set({ applied: null });
      this.notify("info", result ? "다시 적용했습니다." : "다시 적용할 변경이 없습니다.");
      return result?.files ?? [];
    });
    void this.#settle();
  }

  async #edit(
    kind: NonNullable<AppState["busy"]>,
    run: (session: Session) => Promise<AppState["changes"]>,
  ): Promise<void> {
    const session = this.#session;
    if (!session || this.#editing || this.#state.project?.phase !== "ready") return;
    this.#set({ busy: kind });
    const work = async () => {
      try {
        void this.setHighlight(null);
        const files = await run(session);
        const { selection } = this.#state;
        if (selection) {
          // 진행 중이던 분석은 고치기 전 코드를 본 것이라 버린다.
          this.#analysisToken += 1;
          this.#set({ selection: { ...selection, picked: remapPicked(selection.picked, files) } });
        }
        const changes = await this.#services.editor.changes(session.projectDir);
        this.#set({ changes });
        await this.#keepRecovery(session);
        await this.#analyze();
      } catch (error) {
        this.notify("error", messageOf(error));
      }
      this.#set({ busy: null, canUndo: this.#undoDepth > 0, canRedo: this.#redoDepth > 0 });
    };
    this.#editing = work().finally(() => {
      this.#editing = null;
    });
    await this.#editing;
  }

  // ── 대상 화면 ───────────────────────────────────────
  reloadTarget(): void {
    if (this.#state.project?.phase === "ready") this.#target.reload();
  }

  onTargetState(target: AppState["target"]): void {
    // 페이지가 새로 뜨면 넣어 둔 선택 스크립트도 사라진다.
    if (target.loading) {
      if (this.#state.selecting) void this.setSelecting(false);
      this.#highlightToken += 1;
      this.#set({ target, highlighted: null });
    } else {
      this.#set({ target });
    }
  }

  /** 새 페이지의 스크립트가 돌기 전에 불러야 picker가 처음부터 코드 위치를 기록한다. */
  onTargetNavigated(): void {
    // 실패해도 다음에 고를 때 picker가 다시 넣는다.
    this.#picker?.install().catch(() => undefined);
  }

  // ── 설정 ────────────────────────────────────────────
  setDevice(device: DeviceId): void {
    this.#store.update({ device });
    this.#set({ settings: this.#store.settings });
  }

  saveLayout(layout: LayoutSettings): void {
    this.#store.update({ layout });
    this.#set({ settings: this.#store.settings });
  }

  // ── 알림 ────────────────────────────────────────────
  notify(tone: Notice["tone"], text: string): void {
    this.#emit({ type: "notice", notice: { id: this.#nextId++, tone, text } });
  }

  #set(patch: Partial<AppState>): void {
    this.#state = { ...this.#state, ...patch };
    this.#emit({ type: "state", state: this.#state });
  }

  #setProject(patch: Partial<ProjectState>): void {
    const { project } = this.#state;
    if (project) this.#set({ project: { ...project, ...patch } });
  }

  #resetLogs(): void {
    this.#logs = [];
    this.#pendingLogs = [];
    this.#emit({ type: "logs", lines: [], reset: true });
  }

  #addLog(stream: LogLine["stream"], line: string): void {
    const entry = { id: this.#nextId++, stream, line };
    this.#logs.push(entry);
    if (this.#logs.length > MAX_LOG_LINES) this.#logs.splice(0, this.#logs.length - MAX_LOG_LINES);
    this.#pendingLogs.push(entry);
    // 빌드 로그는 한꺼번에 쏟아지므로 묶어서 보낸다.
    this.#logTimer ??= setTimeout(() => {
      this.#logTimer = null;
      const lines = this.#pendingLogs;
      this.#pendingLogs = [];
      if (lines.length > 0) this.#emit({ type: "logs", lines, reset: false });
    }, LOG_FLUSH_MS);
  }
}
