import type { Analysis, EditResult, PickedElement, Session, Shape, Tweaks } from "@fitting-room/contract";
import type { Measured } from "@fitting-room/picker";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RecoveryStore } from "../../src/main/recovery-store";
import type { Services } from "../../src/main/services";
import { SessionController } from "../../src/main/session-controller";
import type { AppEvent, Settings } from "../../src/shared/ipc";

const session: Session = {
  id: "s1",
  projectDir: "/shop",
  url: "http://localhost:46001",
  pathMappings: [],
  attached: false,
  notice: null,
};
const picked: PickedElement = {
  tag: "button",
  text: "주문",
  className: "",
  rect: { x: 0, y: 0, width: 10, height: 10 },
  kind: "button",
  confidence: 1,
  chain: [{ name: "Button", location: { file: "a.tsx", line: 2, column: 1 } }],
};
const analysis: Analysis = {
  componentName: "Button",
  definition: null,
  usage: null,
  currentVariant: null,
  scopes: [
    { scope: "instance", available: true, usageCount: 1, usages: [] },
    { scope: "all", available: false, reason: "안 되는 이유", usageCount: 0, usages: [] },
  ],
};
const edit: EditResult = { editId: "e", files: [{ file: "a.tsx", before: "1\n2\n", after: "0\n1\n2\n" }] };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

function setup(userData: string) {
  const runner = {
    open: vi.fn<Services["runner"]["open"]>(async () => session),
    close: vi.fn(async () => undefined as void),
    cleanupLeftovers: vi.fn(async () => ({ removed: [] as string[] })),
    closeAll: vi.fn(async () => undefined as void),
  };
  let applied = false;
  const editor = {
    analyze: vi.fn(async () => analysis),
    apply: vi.fn(async () => {
      applied = true;
      return edit;
    }),
    adjust: vi.fn<Services["editor"]["adjust"]>(async () => {
      applied = true;
      return edit;
    }),
    undo: vi.fn<Services["editor"]["undo"]>(async () => {
      applied = false;
      return edit;
    }),
    redo: vi.fn<Services["editor"]["redo"]>(async () => {
      applied = true;
      return edit;
    }),
    changes: vi.fn(async () => (applied ? edit.files : [])),
    edits: vi.fn(async () => (applied ? [edit] : [])),
    revert: vi.fn<Services["editor"]["revert"]>(async () => {
      applied = false;
      return edit.files;
    }),
    forget: vi.fn(async () => undefined),
  };
  const picker = {
    install: vi.fn(async () => undefined),
    pick: vi.fn<() => Promise<PickedElement | null>>(async () => picked),
    cancel: vi.fn(async () => undefined),
    highlight: vi.fn(async () => 0),
    clearHighlight: vi.fn(async () => undefined),
    identify: vi.fn(async () => picked),
    preview: vi.fn<(tweaks: Tweaks | null) => Promise<boolean>>(async () => true),
    measure: vi.fn<() => Promise<Measured | null>>(async () => null),
  };
  const target = {
    load: vi.fn(),
    unload: vi.fn(),
    reload: vi.fn(),
    focus: vi.fn(),
    focusApp: vi.fn(),
    evaluate: vi.fn(async () => null as unknown),
  };
  const settings: Settings = {
    device: "pc",
    layout: { leftWidth: 1, leftCollapsed: false, bottomHeight: 1, bottomCollapsed: false },
    assistant: { on: false, agent: null, agreed: [] },
  };
  const store = { settings, recents: [], update: vi.fn<(patch: Partial<Settings>) => void>(), addRecent: vi.fn(), removeRecent: vi.fn() };
  const recovery = new RecoveryStore(userData);
  const events: AppEvent[] = [];
  const style = { id: "pill", kind: "button", name: "알약", description: "", className: "", tags: [], source: { origin: "original" } } as const;
  const assistant = { installed: vi.fn(async () => ["claude" as const]), ask: vi.fn(async () => ({ ok: true as const, ids: ["pill"], reason: "" })), cancel: vi.fn() };
  const controller = new SessionController(
    { runner, editor, styles: [{ ...style, tags: [] }], createPicker: () => picker, assistant },
    target,
    store,
    recovery,
    (event) => events.push(event),
  );
  const notices = () => events.flatMap((event) => (event.type === "notice" ? [event.notice.text] : []));
  return { controller, runner, editor, picker, target, store, recovery, notices, assistant, settings };
}

let context: ReturnType<typeof setup>;
let userData: string;
beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), "fitting-room-user-data-"));
  context = setup(userData);
});
afterEach(() => rmSync(userData, { recursive: true, force: true }));

async function openAndPick() {
  await context.controller.open("/shop");
  await context.controller.setSelecting(true);
  await vi.waitFor(() => expect(context.controller.state.selection?.analysis).toBeTruthy());
}

describe("에이전트로 찾기", () => {
  const ask = (agent: "claude" | "codex") => context.controller.askStyles({ agent, request: "둥근 것" });

  it("사용자가 켜고 동의한 에이전트에게만 묻는다", async () => {
    await openAndPick();
    context.store.update.mockImplementation((patch) => void Object.assign(context.settings, patch));
    expect(await ask("claude")).toEqual({ ok: false, message: null });
    context.controller.setAssistant({ agent: "claude", on: true });
    expect(await ask("claude")).toMatchObject({ ok: true, ids: ["pill"] });
    // 다른 회사로 보내는 것은 따로 켜야 한다
    context.controller.setAgent("codex");
    expect(await ask("codex")).toEqual({ ok: false, message: null });
    context.controller.setAssistant({ agent: "codex", on: true });
    expect(await ask("codex")).toMatchObject({ ok: true });
    expect(context.settings.assistant).toEqual({ on: true, agent: "codex", agreed: ["claude", "codex"] });
    context.controller.setAssistant({ agent: "codex", on: false });
    expect(await ask("codex")).toEqual({ ok: false, message: null });
    expect(context.assistant.ask).toHaveBeenCalledTimes(2);
  });

  it("끄거나 바꾸면 묻고 있던 것도 그만둔다", () => {
    context.controller.setAssistant({ agent: "claude", on: false });
    context.controller.setAgent("codex");
    expect(context.assistant.cancel).toHaveBeenCalledTimes(2);
  });
});

describe("세부 조절", () => {
  const shape: Shape = { paddingX: 16, paddingY: 8, fontSize: 14, fontWeight: 500, borderWidth: 0, radius: 6, borderColor: "#000000", background: "#ffffff", color: "#000000" };
  const look = { radius: 6, height: 36, fontWeight: 500, lightness: 1 };
  const measured = (patch: Partial<Shape>): Measured => ({ shape: { ...shape, ...patch }, backdrop: "#ffffff", borderStyle: null, look });
  const now = () => context.controller.state.selection?.picked.shape;

  beforeEach(async () => {
    context.picker.pick.mockResolvedValue({ ...picked, shape });
    await openAndPick();
  });

  it("미리보기는 코드를 고치지 않고, 적은 값은 화면에 나타날 때까지 덮어 둔다", async () => {
    await context.controller.previewTweaks({ paddingX: 20 });
    expect(context.picker.preview).toHaveBeenLastCalledWith({ paddingX: 20 });
    expect(context.editor.adjust).not.toHaveBeenCalled();

    context.picker.measure.mockResolvedValue(measured({}));
    await context.controller.adjust({ paddingX: 20 }, "instance");
    expect(context.picker.preview).toHaveBeenLastCalledWith({ paddingX: 20 });
    expect(now()?.paddingX).toBe(20);
    expect(context.controller.state).toMatchObject({ canUndo: true, busy: null });
    // 기다리는 동안 다른 값을 움직여도 앞의 값이 옛것으로 돌아가 보이지 않는다
    await context.controller.previewTweaks({ radius: 12 });
    expect(context.picker.preview).toHaveBeenLastCalledWith({ paddingX: 20, radius: 12 });
    context.picker.measure.mockResolvedValue(measured({ paddingX: 20 }));
    await vi.waitFor(() => expect(context.picker.preview).toHaveBeenLastCalledWith(null));
    expect(now()?.paddingX).toBe(20);
  });

  it("앞의 수정이 끝나기 전에 온 조절도 버리지 않고 차례로 적는다", async () => {
    const first = deferred<EditResult>();
    context.editor.adjust.mockReturnValueOnce(first.promise);
    const both = [context.controller.adjust({ paddingX: 20 }, "instance"), context.controller.adjust({ paddingX: 21 }, "instance")];
    await Promise.resolve();
    expect(context.editor.adjust).toHaveBeenCalledTimes(1);
    first.resolve(edit);
    await Promise.all(both);
    expect(context.editor.adjust.mock.calls.map(([, , tweaks]) => tweaks)).toEqual([{ paddingX: 20 }, { paddingX: 21 }]);
    expect(now()?.paddingX).toBe(21);
  });

  it("실패하면 미리보기를 걷고 이유를 알린다", async () => {
    context.editor.adjust.mockRejectedValueOnce(new Error("고칠 수 없습니다."));
    await context.controller.previewTweaks({ paddingX: 20 });
    await context.controller.adjust({ paddingX: 20 }, "instance");
    expect(context.picker.preview).toHaveBeenLastCalledWith(null);
    expect(context.notices()).toContain("고칠 수 없습니다.");
    expect(now()).toEqual(shape);
    expect(context.controller.state.canUndo).toBe(false);
  });

  it("되돌리면 화면에서 다시 잰 값으로 바꾼다", async () => {
    context.picker.measure.mockResolvedValue(measured({ paddingX: 20 }));
    await context.controller.adjust({ paddingX: 20 }, "instance");
    await context.controller.undo();
    context.picker.measure.mockResolvedValue(measured({}));
    await vi.waitFor(() => expect(now()?.paddingX).toBe(16));
    await context.controller.clearSelection();
  });
});

describe("열기와 닫기", () => {
  it("열리면 대상 화면을 띄우고 최근 목록에 넣는다", async () => {
    await context.controller.open("/shop");
    expect(context.controller.state.project).toMatchObject({ name: "shop", phase: "ready", url: session.url });
    expect(context.target.load).toHaveBeenCalledWith(session.url, "s1");
    expect(context.store.addRecent).toHaveBeenCalledWith("/shop");
  });

  it("실패하면 멈춘 단계와 이유를 남기고 다시 시도할 수 있다", async () => {
    context.runner.open.mockImplementationOnce(async (_dir, { onEvent }) => {
      onEvent({ type: "phase", phase: "starting" });
      throw new Error("시작 실패");
    });
    await context.controller.open("/shop");
    expect(context.controller.state.project).toMatchObject({ phase: "failed", failedPhase: "starting", message: "시작 실패" });
    await context.controller.retryOpen();
    expect(context.controller.state.project?.phase).toBe("ready");
  });

  it("이 컴퓨터가 아닌 주소는 열지 않고, 종료할 때 그 세션도 닫는다", async () => {
    context.runner.open.mockResolvedValueOnce({ ...session, url: "http://example.com/" });
    await context.controller.open("/shop");
    expect(context.controller.state.project?.phase).toBe("failed");
    expect(context.target.load).not.toHaveBeenCalled();
    await context.controller.shutdown();
    expect(context.runner.close).toHaveBeenCalledWith("s1");
  });

  it("다른 프로젝트를 열면 먼저 연 것을 닫는다", async () => {
    await context.controller.open("/shop");
    await context.controller.open("/other");
    expect(context.runner.close).toHaveBeenCalledTimes(1);
    expect(context.runner.close.mock.invocationCallOrder[0]).toBeLessThan(context.runner.open.mock.invocationCallOrder[1]!);
  });

  /** 계약대로 signal이 중단되면 정리한 뒤 AbortError로 거절하는 runner */
  const openUntilAborted: Services["runner"]["open"] = (_dir, { signal }) =>
    new Promise((_resolve, reject) => signal!.addEventListener("abort", () => reject(signal!.reason as Error)));

  it("여는 도중 취소하면 중단시키고 실패가 아니라 시작 화면으로 돌아간다", async () => {
    context.runner.open.mockImplementationOnce(openUntilAborted);
    void context.controller.open("/shop");
    await vi.waitFor(() => expect(context.runner.open).toHaveBeenCalled());
    const closing = context.controller.closeProject();
    expect(context.controller.state.project?.phase).toBe("stopping");
    await closing;
    expect(context.controller.state.project).toBeNull();
    expect(context.notices()).toEqual([]);
    await context.controller.open("/shop");
    expect(context.controller.state.project?.phase).toBe("ready");
  });

  it("여는 도중의 질문을 보여 주고 답을 넘긴다. 고른 폴더가 최근 목록에 남는다", async () => {
    const question = { type: "frontend", options: [{ dir: "/repo/apps/web", path: "apps/web", framework: "Vite" }] } as const;
    context.runner.open.mockImplementationOnce(async (_dir, { ask }) => ({ ...session, projectDir: (await ask({ ...question, options: [...question.options] }))! }));
    const opening = context.controller.open("/repo");
    await vi.waitFor(() => expect(context.controller.state.project?.question).toEqual(question));
    context.controller.answerQuestion("/repo/apps/web");
    await opening;
    expect(context.controller.state.project).toMatchObject({ name: "web", dir: "/repo/apps/web", question: null });
    expect(context.store.addRecent).toHaveBeenCalledWith("/repo/apps/web");
  });

  it("묻는 도중 닫으면 그만둔다", async () => {
    context.runner.open.mockImplementationOnce(async (_dir, { ask }) => {
      expect(await ask({ type: "frontend", options: [] })).toBeNull();
      throw new DOMException("취소했습니다.", "AbortError");
    });
    void context.controller.open("/shop");
    await vi.waitFor(() => expect(context.controller.state.project?.question).toBeTruthy());
    await context.controller.closeProject();
    expect(context.controller.state.project).toBeNull();
    expect(context.notices()).toEqual([]);
  });

  it("뜬 뒤에 서버가 꺼지면 알린다", async () => {
    context.runner.open.mockImplementationOnce(async (_dir, { onEvent }) => {
      onEvent({ type: "exited", message: "개발 서버가 꺼졌습니다." });
      return session;
    });
    await context.controller.open("/shop");
    expect(context.notices()).toContain("개발 서버가 꺼졌습니다.");
  });

  it("여는 도중 종료하면 중단시키고 끝난다", async () => {
    context.runner.open.mockImplementationOnce(openUntilAborted);
    void context.controller.open("/shop");
    await vi.waitFor(() => expect(context.runner.open).toHaveBeenCalled());
    expect(await context.controller.shutdown()).toBe(true);
    expect(context.runner.close).not.toHaveBeenCalled();
  });

  it("취소와 동시에 다 열렸으면 받은 세션을 닫는다", async () => {
    const opening = deferred<Session>();
    context.runner.open.mockReturnValueOnce(opening.promise);
    void context.controller.open("/shop");
    const closing = context.controller.closeProject();
    opening.resolve(session);
    await closing;
    expect(context.target.load).not.toHaveBeenCalled();
    expect(context.controller.state.project).toBeNull();
  });

  it("취소한 뒤 정리에 실패하면 이유를 알린다", async () => {
    const opening = deferred<Session>();
    context.runner.open.mockReturnValueOnce(opening.promise);
    void context.controller.open("/shop");
    await vi.waitFor(() => expect(context.runner.open).toHaveBeenCalled());
    const closing = context.controller.closeProject();
    opening.reject(new Error("개발 서버가 남았습니다."));
    await closing;
    expect(context.controller.state.project).toBeNull();
    expect(context.notices()[0]).toContain("개발 서버가 남았습니다.");
  });

  it("종료는 close가 끝날 때까지 기다리고, 실패하면 다시 시도할 수 있다", async () => {
    await context.controller.open("/shop");
    context.runner.close.mockRejectedValueOnce(new Error("끄지 못함"));
    expect(await context.controller.shutdown()).toBe(false);
    expect(context.controller.state.shutdown).toEqual({ status: "failed", message: "끄지 못함" });

    const closing = deferred<void>();
    context.runner.close.mockReturnValueOnce(closing.promise);
    let finished = false;
    const shutdown = context.controller.shutdown().then((ok) => (finished = ok));
    await vi.waitFor(() => expect(context.runner.close).toHaveBeenCalledTimes(2));
    expect(finished).toBe(false);
    closing.resolve();
    expect(await shutdown).toBe(true);
  });

  it("남은 자원 정리가 끝난 뒤에 연다", async () => {
    const cleanup = deferred<{ removed: string[] }>();
    context.runner.cleanupLeftovers.mockReturnValueOnce(cleanup.promise);
    context.controller.start();
    const opening = context.controller.open("/shop");
    await Promise.resolve();
    expect(context.runner.open).not.toHaveBeenCalled();
    cleanup.resolve({ removed: ["a", "b"] });
    await opening;
    expect(context.notices()[0]).toContain("2개를 껐습니다");
  });
});

describe("선택과 편집", () => {
  it("적용하면 고른 요소의 코드 위치를 새 줄로 옮긴다", async () => {
    await openAndPick();
    await context.controller.apply("pill", "instance");
    expect(context.editor.apply).toHaveBeenCalledWith("/shop", picked, "pill", "instance");
    const { state } = context.controller;
    expect(state.selection?.picked.chain[0]?.location?.line).toBe(3);
    expect(state).toMatchObject({ canUndo: true, canRedo: false, busy: null });
  });

  it("고를 수 없는 범위와 모르는 스타일은 적용하지 않는다", async () => {
    await openAndPick();
    await context.controller.apply("pill", "all");
    await context.controller.apply("없는 스타일", "instance");
    expect(context.editor.apply).not.toHaveBeenCalled();
    expect(context.notices()).toContain("안 되는 이유");
  });

  it("적용이 끝나기 전에 온 두 번째 적용은 무시한다", async () => {
    await openAndPick();
    await Promise.all([context.controller.apply("pill", "instance"), context.controller.apply("pill", "instance")]);
    expect(context.editor.apply).toHaveBeenCalledTimes(1);
  });

  it("되돌리기가 실패하면 이유를 알리고 되돌릴 수 있는 상태를 유지한다", async () => {
    await openAndPick();
    await context.controller.apply("pill", "instance");
    context.editor.undo.mockRejectedValueOnce(new Error("파일이 밖에서 바뀌었습니다."));
    await context.controller.undo();
    expect(context.notices()).toContain("파일이 밖에서 바뀌었습니다.");
    expect(context.controller.state.canUndo).toBe(true);
    await context.controller.undo();
    expect(context.controller.state).toMatchObject({ canUndo: false, canRedo: true });
  });

  it("페이지가 새로 뜨면 선택 모드를 끄고 늦게 온 결과를 버린다", async () => {
    const pick = deferred<PickedElement | null>();
    context.picker.pick.mockReturnValueOnce(pick.promise);
    await context.controller.open("/shop");
    await context.controller.setSelecting(true);
    context.controller.onTargetState({ loading: true, error: null });
    pick.resolve(picked);
    await pick.promise;
    expect(context.controller.state).toMatchObject({ selecting: false, selection: null });
  });
});

describe("실제 picker의 결과", () => {
  const at = (line: number) => ({ file: "a.tsx", line, column: 1 });
  const pickChain = async (...lines: (number | null)[]) => {
    const chain = lines.map((line) => ({ name: "Button", location: line === null ? null : at(line) }));
    context.picker.pick.mockResolvedValueOnce({ ...picked, chain });
    await context.controller.open("/shop");
    await context.controller.setSelecting(true);
    await vi.waitFor(() => {
      const { selection } = context.controller.state;
      expect(selection?.analysis ?? selection?.error).toBeTruthy();
    });
  };

  it.each([
    ["정의", [null, 2]],
    ["쓴 자리", [1, null, 3]],
  ])("%s 위치를 모르면 이유를 보여 주고 적용을 막는다", async (_name, lines) => {
    await pickChain(...lines);
    expect(context.controller.state.selection?.error).toContain("원본 위치를 찾지 못했습니다");
    await context.controller.apply("pill", "instance");
    expect(context.editor.analyze).not.toHaveBeenCalled();
    expect(context.editor.apply).not.toHaveBeenCalled();
  });

  it("더 바깥쪽을 모르면 아는 데까지만 편집기에 넘긴다", async () => {
    await pickChain(1, 2, null, 4);
    const sent = { ...picked, chain: [1, 2].map((line) => ({ name: "Button", location: at(line) })) };
    expect(context.editor.analyze).toHaveBeenCalledWith("/shop", sent);
  });

  it("한 단계뿐인 결과는 그대로 분석한다", async () => {
    await pickChain(7);
    expect(context.controller.state.selection).toMatchObject({ error: null, analysis });
  });

  it("새 페이지로 바뀔 때마다 스크립트를 넣고, 고르던 중이면 취소한다", async () => {
    context.picker.pick.mockReturnValueOnce(new Promise(() => undefined));
    await context.controller.open("/shop");
    await context.controller.setSelecting(true);
    context.controller.onTargetState({ loading: true, error: null });
    context.controller.onTargetNavigated();
    expect(context.picker.cancel).toHaveBeenCalled();
    expect(context.picker.install).toHaveBeenCalledTimes(1);
    expect(context.controller.state.selecting).toBe(false);
  });

  it("강조한 개수를 상태에 남기고, 끄면 지운다", async () => {
    await openAndPick();
    context.picker.highlight.mockResolvedValueOnce(3);
    await context.controller.setHighlight("instance");
    expect(context.controller.state.highlighted).toBe(3);
    await context.controller.setHighlight(null);
    expect(context.controller.state.highlighted).toBeNull();
  });

  it("대상 페이지가 답하지 않아도 적용과 닫기가 멈추지 않는다", async () => {
    await openAndPick();
    await context.controller.setHighlight("instance");
    context.picker.clearHighlight.mockReturnValue(new Promise(() => undefined));
    context.picker.cancel.mockReturnValue(new Promise(() => undefined));
    await context.controller.apply("pill", "instance");
    expect(context.editor.apply).toHaveBeenCalled();
    await context.controller.undo();
    expect(await context.controller.confirmClose("quit")).toBe(true);
  });
});

describe("종료", () => {
  it("앱이 모르는 세션까지 closeAll로 정리하고, 그것이 실패하면 알린다", async () => {
    context.runner.closeAll.mockRejectedValueOnce(new Error("개발 서버가 남았습니다."));
    expect(await context.controller.shutdown()).toBe(false);
    expect(context.controller.state.shutdown).toEqual({ status: "failed", message: "개발 서버가 남았습니다." });
    expect(await context.controller.shutdown()).toBe(true);
    expect(context.runner.closeAll).toHaveBeenCalledTimes(2);
  });

  it("정리가 끝나지 않으면 제한 시간 뒤에 실패로 알린다", async () => {
    context.runner.closeAll.mockReturnValueOnce(new Promise(() => undefined));
    expect(await context.controller.shutdown(20)).toBe(false);
    expect(context.controller.state.shutdown?.message).toContain("너무 오래");
  });

  it("취소하다 정리에 실패한 이유는 runner가 보낸 이벤트로 알린다", async () => {
    context.runner.open.mockImplementationOnce(
      (_dir, { onEvent, signal }) =>
        new Promise((_resolve, reject) =>
          signal!.addEventListener("abort", () => {
            onEvent({ type: "phase", phase: "failed", message: "다 지우지 못했습니다." });
            reject(new DOMException("취소했습니다.", "AbortError"));
          }),
        ),
    );
    void context.controller.open("/shop");
    await vi.waitFor(() => expect(context.runner.open).toHaveBeenCalled());
    await context.controller.closeProject();
    expect(context.notices()).toEqual(["다 지우지 못했습니다."]);
    expect(context.controller.state.project).toBeNull();
  });

  it("실패한 명령의 원래 출력은 로그에 겹치지 않게 남긴다", async () => {
    context.runner.open.mockImplementationOnce(async (_dir, { onEvent }) => {
      onEvent({ type: "log", stream: "stderr", line: "한 줄" });
      throw Object.assign(new Error("시작 실패"), { detail: "한 줄\n두 줄\n" });
    });
    await context.controller.open("/shop");
    expect(context.controller.logs.map((item) => item.line)).toEqual(["한 줄", "두 줄"]);
  });
});

describe("변경 보호", () => {
  beforeEach(async () => {
    await openAndPick();
    await context.controller.apply("pill", "instance");
  });

  const asked = () => vi.waitFor(() => expect(context.controller.state.closePrompt).toMatchObject({ fileCount: 1 }));

  it("계속 작업을 고르면 닫지 않는다", async () => {
    const closing = context.controller.closeProject();
    await asked();
    context.controller.answerClosePrompt("cancel");
    await closing;
    expect(context.runner.close).not.toHaveBeenCalled();
    expect(context.controller.state).toMatchObject({ closePrompt: null, project: { phase: "ready" } });
  });

  it("그대로 두고 닫기를 고르면 되돌리지 않고 닫은 뒤 다른 프로젝트를 연다", async () => {
    const opening = context.controller.open("/other");
    await asked();
    expect(context.controller.state.closePrompt?.reason).toBe("open");
    expect(context.runner.open).toHaveBeenCalledTimes(1);
    context.controller.answerClosePrompt("keep");
    await opening;
    expect(context.editor.revert).not.toHaveBeenCalled();
    expect(context.editor.forget).toHaveBeenCalledWith("/shop");
    expect(context.runner.close).toHaveBeenCalledTimes(1);
    expect(context.runner.open).toHaveBeenCalledTimes(2);
  });

  it("되돌리고 닫기는 다 되돌린 뒤에 닫는다", async () => {
    const closing = context.controller.closeProject();
    await asked();
    context.controller.answerClosePrompt("revert");
    await closing;
    expect(context.editor.revert).toHaveBeenCalledWith("/shop", [edit]);
    expect(context.editor.revert.mock.invocationCallOrder[0]).toBeLessThan(context.runner.close.mock.invocationCallOrder[0]!);
    expect(context.controller.state.project).toBeNull();
  });

  it("되돌리지 못하면 이유를 알리고 닫지 않는다", async () => {
    context.editor.revert.mockRejectedValueOnce(new Error("같은 줄을 고쳤습니다."));
    const closing = context.controller.closeProject();
    await asked();
    context.controller.answerClosePrompt("revert");
    await closing;
    expect(context.runner.close).not.toHaveBeenCalled();
    expect(context.controller.state).toMatchObject({ closePrompt: null, canUndo: true, project: { phase: "ready" } });
    expect(context.notices()).toContain("되돌리지 못했습니다. 같은 줄을 고쳤습니다.");
  });

  it("변경을 읽지 못해도 적용한 적이 있으면 묻는다", async () => {
    context.editor.changes.mockRejectedValueOnce(new Error("읽기 실패"));
    const confirming = context.controller.confirmClose("quit");
    await asked();
    // 이미 묻는 중이면 두 번째 요청으로 닫히지 않는다.
    expect(await context.controller.confirmClose("quit")).toBe(false);
    context.controller.answerClosePrompt("cancel");
    expect(await confirming).toBe(false);
  });

  it("전부 되돌렸으면 묻지 않는다", async () => {
    await context.controller.undo();
    expect(await context.controller.confirmClose("quit")).toBe(true);
  });

  describe("갑자기 꺼질 때를 대비한 기록", () => {
    /** 앱이 다시 켜졌을 때 보이는 것 */
    const nextLaunch = () => setup(userData);

    it("적용할 때마다 남기고, 전부 되돌리면 지우고, 다시 적용하면 또 남긴다", async () => {
      const [item] = context.recovery.list();
      expect(item).toMatchObject({ projectDir: "/shop", fileCount: 1 });
      expect(context.recovery.read(item!.id).edits).toEqual([edit]);
      await context.controller.undo();
      expect(context.recovery.list()).toEqual([]);
      await context.controller.redo();
      expect(context.recovery.list()).toHaveLength(1);
    });

    it.each(["keep", "revert"] as const)("닫을 때 %s를 고르면 지운다", async (decision) => {
      const closing = context.controller.closeProject();
      await asked();
      expect(context.recovery.list()).toHaveLength(1);
      context.controller.answerClosePrompt(decision);
      await closing;
      expect(context.recovery.list()).toEqual([]);
    });

    it("앱을 끌 때 그대로 두기로 했으면 정리에 실패해도 다시 묻지 않는다", async () => {
      context.runner.close.mockRejectedValue(new Error("끄지 못함"));
      expect(await context.controller.shutdown()).toBe(false);
      expect(nextLaunch().controller.state.recoveries).toEqual([]);
    });

    it("다음 실행에서 되돌리고, 실패하면 기록을 남긴다", async () => {
      const next = nextLaunch();
      const { id } = next.controller.state.recoveries[0]!;
      next.editor.revert.mockRejectedValueOnce(new Error("같은 줄을 고쳤습니다."));
      await next.controller.revertRecovery(id);
      expect(next.notices()[0]).toContain("되돌리지 못했습니다");
      expect(next.recovery.list()).toHaveLength(1);

      await next.controller.revertRecovery(id);
      expect(next.editor.revert).toHaveBeenLastCalledWith("/shop", [edit]);
      expect(next.controller.state.recoveries).toEqual([]);
      expect(next.recovery.list()).toEqual([]);
    });

    it("그대로 두면 기록만 지우고, 고르기 전에는 다른 프로젝트를 열고 닫아도 남는다", async () => {
      const next = nextLaunch();
      await next.controller.open("/other");
      await next.controller.closeProject();
      expect(next.recovery.list()).toHaveLength(1);
      next.controller.discardRecovery(next.controller.state.recoveries[0]!.id);
      expect(next.recovery.list()).toEqual([]);
      expect(next.editor.revert).not.toHaveBeenCalled();
    });

    it("남기지 못하면 알리고, 깨진 파일은 건너뛰되 지우지 않는다", async () => {
      rmSync(join(userData, "recovery"), { recursive: true });
      writeFileSync(join(userData, "recovery"), "");
      await context.controller.undo();
      await context.controller.redo();
      expect(context.notices().some((text) => text.includes("기록을 남기지 못했습니다"))).toBe(true);

      rmSync(join(userData, "recovery"));
      mkdirSync(join(userData, "recovery"));
      const broken = join(userData, "recovery", "x.json");
      writeFileSync(broken, "{");
      expect(nextLaunch().controller.state.recoveries).toEqual([]);
      expect(existsSync(broken)).toBe(true);
    });
  });
});
