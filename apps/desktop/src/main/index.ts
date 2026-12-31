import { join } from "node:path";
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, session } from "electron";
import type { Input } from "electron";
import { API_METHODS, channelOf, EVENT_CHANNEL } from "../shared/ipc";
import type { AppEvent, CommandId, FittingRoomApi } from "../shared/ipc";
import { APP_ORIGIN, applyDevPolicy, registerAppScheme, serveApp } from "./app-protocol";
import { installMenu } from "./menu";
import { RecoveryStore } from "./recovery-store";
import { createServices } from "./services";
import { SessionController } from "./session-controller";
import { SettingsStore } from "./settings-store";
import { commandForInput } from "./shortcuts";
import { TargetView } from "./target-view";
import { inputSchemas } from "./validate";

// 정리에 실패한 채 아무도 답하지 않아도 앱은 꺼져야 한다. 남은 것은 다음 실행 때 정리한다.
const AUTO_QUIT_MS = Number((app.isPackaged ? undefined : process.env["FITTING_ROOM_AUTO_QUIT_MS"]) ?? 30_000);

const devUrl = app.isPackaged ? undefined : process.env["ELECTRON_RENDERER_URL"];
// 전용 주소는 URL.origin이 "null"이라 프로토콜과 호스트를 직접 견준다.
const originOf = (url: string) => {
  const { protocol, host } = new URL(url);
  return `${protocol}//${host}`;
};
const appOrigin = originOf(devUrl ?? APP_ORIGIN);

const backgroundColor = () => (nativeTheme.shouldUseDarkColors ? "#1a1c1e" : "#f7f7f6");

function createWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 900,
    minHeight: 600,
    show: false,
    title: "Fitting Room",
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
    trafficLightPosition: { x: 14, y: 13 },
    backgroundColor: backgroundColor(),
    webPreferences: {
      preload: join(import.meta.dirname, "../preload/index.cjs"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  nativeTheme.on("updated", () => {
    if (!window.isDestroyed()) window.setBackgroundColor(backgroundColor());
  });
  window.once("ready-to-show", () => window.show());
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  return window;
}

function run(): void {
  // 포장한 앱은 묶인 아이콘을 쓴다. 터미널에서 켜면 Electron 아이콘이 나와서 바꿔 준다.
  if (!app.isPackaged) app.dock?.setIcon(join(import.meta.dirname, "../../build/icon.png"));
  if (devUrl) applyDevPolicy(devUrl);
  else serveApp(join(import.meta.dirname, "../renderer"));
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));

  const window = createWindow();
  const services = createServices();
  const store = new SettingsStore(app.getPath("userData"));
  const recovery = new RecoveryStore(app.getPath("userData"));
  let autoQuit: ReturnType<typeof setTimeout> | undefined;
  let covered = false;
  let quit: "idle" | "cleaning" | "failed" | "done" = "idle";

  const emit = (event: AppEvent) => {
    if (!window.isDestroyed()) window.webContents.send(EVENT_CHANNEL, event);
  };

  const runCommand = (command: CommandId, from: "app" | "target") => {
    if (covered && (command === "undo" || command === "redo")) {
      // 팔레트처럼 글을 쓰는 창이 떠 있으면 글자 되돌리기로 쓴다.
      window.webContents[command]();
      return;
    }
    if (command === "palette" || command === "focus-next") window.webContents.focus();
    emit({ type: "command", command, from });
  };

  const onInput = (input: Input, from: "app" | "target"): boolean => {
    if (from === "target" && controller.state.selecting && input.type === "keyDown" && input.key === "Enter") {
      void controller.pickFocused();
      return true;
    }
    const command = commandForInput(input, process.platform);
    if (!command || input.isAutoRepeat) return command !== null;
    if (covered && (command === "undo" || command === "redo")) return false;
    runCommand(command, from);
    return true;
  };

  const target = new TargetView({
    window,
    appContents: window.webContents,
    device: store.settings.device,
    onState: (state) => controller.onTargetState(state),
    onNavigated: () => controller.onTargetNavigated(),
    onBlocked: (message) => controller.notify("error", message),
    onInput: (input) => onInput(input, "target"),
  });
  const controller = new SessionController(services, target, store, recovery, emit);

  window.webContents.on("before-input-event", (event, input) => {
    if (onInput(input, "app")) event.preventDefault();
  });
  installMenu((command) => {
    const from = window.webContents.isFocused() ? "app" : "target";
    runCommand(command, from);
  });

  const finishQuit = () => {
    quit = "done";
    app.quit();
  };
  const shutdown = async () => {
    if (quit === "cleaning" || quit === "done") return;
    if (window.isMinimized()) window.restore();
    if (!(await controller.confirmClose("quit"))) return;
    clearTimeout(autoQuit);
    quit = "cleaning";
    target.setCovered(true);
    const cleaned = await controller.shutdown();
    // 기다리는 동안 "그대로 끄기"를 골랐으면 이미 꺼지는 중이다.
    if (quit !== "cleaning") return;
    if (cleaned) finishQuit();
    else {
      quit = "failed";
      autoQuit = setTimeout(finishQuit, AUTO_QUIT_MS);
    }
  };

  const handlers: { [Method in keyof FittingRoomApi]: FittingRoomApi[Method] } = {
    getInitialData: async () => ({
      state: controller.state,
      logs: controller.logs,
      styles: services.styles,
      platform: process.platform,
    }),
    openFolderDialog: async () => {
      const result = await dialog.showOpenDialog(window, {
        title: "프로젝트 폴더 열기",
        buttonLabel: "열기",
        properties: ["openDirectory"],
      });
      const dir = result.filePaths[0];
      if (!result.canceled && dir) void controller.open(dir);
    },
    // 여는 데 몇 분이 걸릴 수 있다. 진행 상황은 상태 이벤트로 보낸다.
    openRecent: async (dir) => void controller.open(dir),
    removeRecent: async (dir) => controller.removeRecent(dir),
    retryOpen: async () => void controller.retryOpen(),
    closeProject: async () => void controller.closeProject(),
    setSelecting: (on) => controller.setSelecting(on),
    clearSelection: () => controller.clearSelection(),
    setHighlight: (scope) => controller.setHighlight(scope),
    applyStyle: ({ styleId, scope }) => controller.apply(styleId, scope),
    previewTweaks: (tweaks) => controller.previewTweaks(tweaks),
    adjustStyle: ({ tweaks, scope }) => controller.adjust(tweaks, scope),
    findAgents: () => services.assistant.installed(),
    setAgent: async (agent) => controller.setAgent(agent),
    setAssistant: async (input) => controller.setAssistant(input),
    askStyles: (input) => controller.askStyles(input),
    cancelAsk: async () => services.assistant.cancel(),
    undo: () => controller.undo(),
    redo: () => controller.redo(),
    answerQuestion: async (answer) => controller.answerQuestion(answer),
    revertRecovery: (id) => controller.revertRecovery(id),
    discardRecovery: async (id) => controller.discardRecovery(id),
    answerClosePrompt: async (decision) => controller.answerClosePrompt(decision),
    reloadTarget: async () => controller.reloadTarget(),
    setDevice: async (device) => {
      target.setDevice(device);
      controller.setDevice(device);
    },
    saveLayout: async (layout) => controller.saveLayout(layout),
    setTargetBounds: async (bounds) => target.setArea(bounds),
    captureTarget: () => target.capture(),
    setTargetCovered: async (next) => {
      covered = next;
      target.setCovered(next || quit !== "idle");
    },
    focusTarget: async () => target.focus(),
    retryShutdown: shutdown,
    forceQuit: async () => {
      // 정리가 끝나지 않았을 때만 허용한다. 남은 것은 다음 실행 때 cleanupLeftovers가 지운다.
      if (quit !== "idle") finishQuit();
    },
  };
  for (const method of API_METHODS) {
    ipcMain.handle(channelOf(method), (event, input: unknown) => {
      const frame = event.senderFrame;
      if (event.sender !== window.webContents || !frame || frame.parent || originOf(frame.url) !== appOrigin) {
        throw new Error("허용하지 않은 화면에서 온 요청입니다.");
      }
      const handler = handlers[method] as (value: unknown) => Promise<unknown>;
      return handler(inputSchemas[method].parse(input));
    });
  }

  // 화면이 죽으면 닫기 확인에 답할 수 없어 앱을 끌 수도 없다. 상태는 main에 있으니 다시 띄우면 이어진다.
  window.webContents.on("render-process-gone", (_event, { reason }) => {
    if (reason !== "clean-exit" && quit !== "done") window.webContents.reload();
  });
  window.on("close", (event) => {
    if (quit === "done") return;
    event.preventDefault();
    void shutdown();
  });
  app.on("before-quit", (event) => {
    if (quit === "done") return;
    event.preventDefault();
    void shutdown();
  });
  app.on("window-all-closed", () => app.quit());
  app.on("second-instance", () => {
    if (window.isMinimized()) window.restore();
    window.focus();
  });

  controller.start();
  void window.loadURL(devUrl ?? `${APP_ORIGIN}/index.html`);
}

registerAppScheme();
// 두 번째 앱이 첫 번째 앱의 설정 파일을 덮어쓰지 않게 하나만 띄운다.
if (app.requestSingleInstanceLock()) void app.whenReady().then(run);
else app.quit();
