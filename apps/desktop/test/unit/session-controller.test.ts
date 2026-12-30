import type { Analysis, EditResult, PickedElement, Session } from "@fitting-room/contract";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Services } from "../../src/main/services";
import { SessionController } from "../../src/main/session-controller";
import type { AppEvent, Settings } from "../../src/shared/ipc";

const session: Session = {
  id: "s1",
  originalDir: "/shop",
  projectDir: "/work/shop",
  url: "http://localhost:46001",
  pathMappings: [],
  originalHasUncommittedChanges: false,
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

function setup() {
  const runner = {
    open: vi.fn<Services["runner"]["open"]>(async () => session),
    close: vi.fn(async () => undefined as void),
    cleanupLeftovers: vi.fn(async () => ({ removed: [] as string[] })),
  };
  const editor = {
    analyze: vi.fn(async () => analysis),
    apply: vi.fn(async () => edit),
    undo: vi.fn<Services["editor"]["undo"]>(async () => edit),
    redo: vi.fn<Services["editor"]["redo"]>(async () => edit),
    changes: vi.fn(async () => edit.files),
  };
  const picker = {
    pick: vi.fn<() => Promise<PickedElement | null>>(async () => picked),
    cancel: vi.fn(async () => undefined),
    highlight: vi.fn(async () => undefined),
    clearHighlight: vi.fn(async () => undefined),
    identify: vi.fn(async () => picked),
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
  };
  const store = { settings, recents: [], update: vi.fn(), addRecent: vi.fn(), removeRecent: vi.fn() };
  const events: AppEvent[] = [];
  const style = { id: "pill", kind: "button", name: "알약", description: "", className: "", tags: [], source: { origin: "original" } } as const;
  const controller = new SessionController(
    { runner, editor, styles: [{ ...style, tags: [] }], createPicker: () => picker },
    target,
    store,
    (event) => events.push(event),
  );
  const notices = () => events.flatMap((event) => (event.type === "notice" ? [event.notice.text] : []));
  return { controller, runner, editor, picker, target, store, notices };
}

let context: ReturnType<typeof setup>;
beforeEach(() => {
  context = setup();
});

async function openAndPick() {
  await context.controller.open("/shop");
  await context.controller.setSelecting(true);
  await vi.waitFor(() => expect(context.controller.state.selection?.analysis).toBeTruthy());
}

describe("열기와 닫기", () => {
  it("열리면 대상 화면을 띄우고 최근 목록에 넣는다", async () => {
    await context.controller.open("/shop");
    expect(context.controller.state.project).toMatchObject({ name: "shop", phase: "ready", url: session.url });
    expect(context.target.load).toHaveBeenCalledWith(session.url, "s1");
    expect(context.store.addRecent).toHaveBeenCalledWith("/shop");
  });

  it("실패하면 멈춘 단계와 이유를 남기고 다시 시도할 수 있다", async () => {
    context.runner.open.mockImplementationOnce(async (_dir, onEvent) => {
      onEvent({ type: "phase", phase: "building" });
      throw new Error("빌드 실패");
    });
    await context.controller.open("/shop");
    expect(context.controller.state.project).toMatchObject({ phase: "failed", failedPhase: "building", message: "빌드 실패" });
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

  it("여는 도중 취소하면 열린 뒤 바로 닫는다", async () => {
    const opening = deferred<Session>();
    context.runner.open.mockReturnValueOnce(opening.promise);
    void context.controller.open("/shop");
    const closing = context.controller.closeProject();
    opening.resolve(session);
    await closing;
    expect(context.runner.close).toHaveBeenCalledWith("s1");
    expect(context.target.load).not.toHaveBeenCalled();
    expect(context.controller.state.project).toBeNull();
  });

  it("종료는 close가 끝날 때까지 기다리고, 실패하면 다시 시도할 수 있다", async () => {
    await context.controller.open("/shop");
    context.runner.close.mockRejectedValueOnce(new Error("Docker 응답 없음"));
    expect(await context.controller.shutdown()).toBe(false);
    expect(context.controller.state.shutdown).toEqual({ status: "failed", message: "Docker 응답 없음" });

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
    expect(context.notices()[0]).toContain("2개를 정리했습니다");
  });
});

describe("선택과 편집", () => {
  it("적용하면 고른 요소의 코드 위치를 새 줄로 옮긴다", async () => {
    await openAndPick();
    await context.controller.apply("pill", "instance");
    expect(context.editor.apply).toHaveBeenCalledWith("/work/shop", picked, "pill", "instance");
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
