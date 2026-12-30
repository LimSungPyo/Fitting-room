import { WebContentsView, session as electronSession } from "electron";
import type { BaseWindow, Input, WebContents } from "electron";
import { layoutTarget } from "../shared/device";
import type { AppState, DeviceId, Rect } from "../shared/ipc";
import { isAllowedNavigation } from "./navigation";
import type { TargetPort } from "./session-controller";

const ERR_ABORTED = -3;

interface TargetViewOptions {
  window: BaseWindow;
  appContents: WebContents;
  device: DeviceId;
  onState(state: AppState["target"]): void;
  /** 새 문서로 막 바뀌어 페이지 스크립트가 아직 돌지 않은 때 */
  onNavigated(): void;
  onBlocked(message: string): void;
  /** true를 돌려주면 대상 페이지에 키를 넘기지 않는다 */
  onInput(input: Input): boolean;
}

/** 사용자 프로젝트를 띄우는 화면. 믿을 수 없는 페이지로 다루며 앱 API를 전혀 주지 않는다. */
export class TargetView implements TargetPort {
  readonly #options: TargetViewOptions;
  #view: WebContentsView | null = null;
  #url = "";
  #area: Rect | null = null;
  #device: DeviceId;
  #covered = false;
  #failed = false;
  readonly #running = new Set<(reason: Error) => void>();

  constructor(options: TargetViewOptions) {
    this.#options = options;
    this.#device = options.device;
  }

  load(url: string, sessionId: string): void {
    this.unload();
    const partition = `target-${sessionId}`;
    this.#lockDown(partition);
    const view = new WebContentsView({
      webPreferences: { partition, nodeIntegration: false, contextIsolation: true, sandbox: true },
    });
    this.#view = view;
    this.#url = url;
    this.#watch(view.webContents);
    this.#options.window.contentView.addChildView(view);
    this.#layout();
    this.#go(url);
  }

  unload(): void {
    const view = this.#view;
    if (!view) return;
    this.#view = null;
    this.#interrupt();
    this.#options.window.contentView.removeChildView(view);
    view.webContents.close();
  }

  reload(): void {
    const contents = this.#view?.webContents;
    if (!contents) return;
    // 처음부터 못 연 페이지는 reload()로 살아나지 않는다.
    if (this.#failed || !contents.getURL()) this.#go(this.#url);
    else contents.reload();
  }

  focus(): void {
    this.#view?.webContents.focus();
  }

  focusApp(): void {
    this.#options.appContents.focus();
  }

  async evaluate(code: string): Promise<unknown> {
    const contents = this.#view?.webContents;
    if (!contents) throw new Error("대상 화면이 열려 있지 않습니다.");
    // webContents 쪽 메서드는 페이지가 다 열릴 때까지 기다려서, 스크립트를 일찍 넣을 수 없다.
    // 실행 중에 페이지가 바뀌면 답이 영영 오지 않을 수 있어 직접 끊는다.
    let stop!: (reason: Error) => void;
    const interrupted = new Promise<never>((_resolve, reject) => {
      stop = reject;
    });
    this.#running.add(stop);
    try {
      return await Promise.race([contents.mainFrame.executeJavaScript(code), interrupted]);
    } finally {
      this.#running.delete(stop);
    }
  }

  #interrupt(): void {
    for (const stop of this.#running) stop(new Error("대상 화면이 새로 열려 중단했습니다."));
    this.#running.clear();
  }

  setArea(area: Rect | null): void {
    this.#area = area;
    this.#layout();
  }

  setDevice(device: DeviceId): void {
    this.#device = device;
    this.#layout();
  }

  setCovered(covered: boolean): void {
    this.#covered = covered;
    this.#layout();
  }

  async capture(): Promise<string | null> {
    if (!this.#view?.getVisible()) return null;
    const image = await this.#view.webContents.capturePage();
    if (image.isEmpty()) return null;
    return `data:image/jpeg;base64,${image.toJPEG(90).toString("base64")}`;
  }

  #go(url: string): void {
    // 실패는 did-fail-load에서 다룬다.
    this.#view?.webContents.loadURL(url).catch(() => undefined);
  }

  #layout(): void {
    const view = this.#view;
    if (!view) return;
    const area = this.#area;
    const visible = Boolean(area && area.width > 0 && area.height > 0) && !this.#covered && !this.#failed;
    view.setVisible(visible);
    if (!area || !visible) return;
    const { bounds, zoom } = layoutTarget(area, this.#device);
    view.setBounds(bounds);
    view.webContents.setZoomFactor(zoom);
  }

  #setFailed(error: string | null, loading: boolean): void {
    this.#failed = error !== null;
    this.#layout();
    this.#options.onState({ loading, error });
  }

  #lockDown(partition: string): void {
    const target = electronSession.fromPartition(partition);
    target.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    target.setPermissionCheckHandler(() => false);
    target.setDevicePermissionHandler(() => false);
    target.on("will-download", (event) => {
      event.preventDefault();
      this.#options.onBlocked("대상 화면의 파일 내려받기를 막았습니다.");
    });
  }

  #watch(contents: WebContents): void {
    const guard = (event: { preventDefault(): void }, url: string) => {
      if (isAllowedNavigation(url, this.#url)) return;
      event.preventDefault();
      this.#options.onBlocked(`프로젝트 밖으로 이동하려 해서 막았습니다: ${url.slice(0, 200)}`);
    };
    contents.on("will-navigate", (event) => guard(event, event.url));
    contents.on("will-redirect", (event) => {
      if (event.isMainFrame) guard(event, event.url);
    });
    contents.setWindowOpenHandler(({ url }) => {
      this.#options.onBlocked(`새 창을 열려 해서 막았습니다: ${url.slice(0, 200)}`);
      return { action: "deny" };
    });
    // 페이지의 "나가시겠습니까?" 확인이 새로 고침과 종료를 막지 못하게 한다.
    contents.on("will-prevent-unload", (event) => event.preventDefault());

    contents.on("did-start-navigation", (event) => {
      if (event.isMainFrame && !event.isSameDocument) this.#setFailed(null, true);
    });
    contents.on("did-navigate", () => {
      this.#interrupt();
      this.#layout();
      this.#options.onNavigated();
    });
    contents.on("dom-ready", () => {
      if (!this.#failed) this.#setFailed(null, false);
    });
    contents.on("did-fail-load", (_event, code, description, _url, isMainFrame) => {
      if (!isMainFrame) return;
      if (code === ERR_ABORTED) {
        this.#options.onState({ loading: false, error: null });
        return;
      }
      this.#setFailed(`페이지를 열지 못했습니다. (${description})`, false);
    });
    contents.on("render-process-gone", (_event, details) => {
      if (this.#view?.webContents !== contents) return;
      this.#interrupt();
      this.#setFailed(`대상 화면이 멈췄습니다. (${details.reason})`, false);
    });
    contents.on("before-input-event", (event, input) => {
      if (this.#options.onInput(input)) event.preventDefault();
    });
  }
}
