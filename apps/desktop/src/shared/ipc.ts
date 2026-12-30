import type { AgentId, AssistantSettings } from "./agents";
import type {
  Analysis,
  ApplyScope,
  EditResult,
  PickedElement,
  RunnerQuestion,
  SessionPhase,
  StyleItem,
  Tweaks,
} from "@fitting-room/contract";

export type FileChange = EditResult["files"][number];
export type DeviceId = "pc" | "tablet" | "mobile";
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface LayoutSettings {
  leftWidth: number;
  leftCollapsed: boolean;
  bottomHeight: number;
  bottomCollapsed: boolean;
}

export interface Settings {
  device: DeviceId;
  layout: LayoutSettings;
  /** 스타일을 문장으로 찾을 때 쓸 에이전트. 사용자가 켜야만 쓴다 */
  assistant: AssistantSettings;
}

/** message가 null이면 새로 묻거나 그만둬서 버린 답이다 */
export type AskResult = { ok: true; ids: string[]; reason: string } | { ok: false; message: string | null };

export interface RecentProject {
  dir: string;
  name: string;
  openedAt: number;
  /** 폴더가 지워졌거나 옮겨졌으면 true */
  missing: boolean;
}

/** 앱이 갑자기 꺼져, 둘지 되돌릴지 고르지 못한 변경 */
export interface RecoveryItem {
  id: string;
  name: string;
  projectDir: string;
  savedAt: number;
  fileCount: number;
}

export interface ProjectState {
  name: string;
  /** 연 폴더. 다 열리면 그 안에서 고른 프론트엔드 폴더가 된다 */
  dir: string;
  phase: SessionPhase;
  /** 실패했을 때 어느 단계에서 멈췄는지 */
  failedPhase: SessionPhase | null;
  message: string | null;
  url: string | null;
  /** 여는 도중 사용자에게 묻는 것 */
  question: RunnerQuestion | null;
  /** 다 열린 뒤 알려 줄 것 */
  notice: string | null;
}

export interface SelectionState {
  /** 새로 고를 때마다 바뀐다. 상태는 IPC로 복사돼 와서 객체를 견줘서는 새로 골랐는지 알 수 없다 */
  id: number;
  picked: PickedElement;
  analysis: Analysis | null;
  error: string | null;
}

export type CloseReason = "close" | "open" | "quit";
export type CloseDecision = "keep" | "revert" | "cancel";

export interface AppState {
  project: ProjectState | null;
  target: { loading: boolean; error: string | null };
  selecting: boolean;
  selection: SelectionState | null;
  /** 화면에 표시한 사용처 수. 표시하지 않으면 null */
  highlighted: number | null;
  /** 마지막으로 적용한 스타일. 되돌리면 비운다 */
  applied: { styleId: string; scope: ApplyScope } | null;
  busy: "apply" | "undo" | "redo" | null;
  changes: FileChange[];
  canUndo: boolean;
  canRedo: boolean;
  /** 되돌리지 않은 변경이 있어 닫아도 되는지 묻는 중 */
  closePrompt: { reason: CloseReason; fileCount: number; reverting: boolean } | null;
  recents: RecentProject[];
  recoveries: RecoveryItem[];
  settings: Settings;
  shutdown: { status: "cleaning" | "failed"; message: string | null } | null;
}

export interface LogLine {
  id: number;
  stream: "stdout" | "stderr";
  line: string;
}

export interface Notice {
  id: number;
  tone: "info" | "error";
  text: string;
}

export const COMMAND_IDS = [
  "open-folder",
  "toggle-select",
  "undo",
  "redo",
  "palette",
  "toggle-left",
  "toggle-bottom",
  "focus-next",
  "reload",
] as const;
export type CommandId = (typeof COMMAND_IDS)[number];

export type AppEvent =
  | { type: "state"; state: AppState }
  | { type: "logs"; lines: LogLine[]; reset: boolean }
  | { type: "notice"; notice: Notice }
  | { type: "command"; command: CommandId; from: "app" | "target" };

export interface InitialData {
  state: AppState;
  logs: LogLine[];
  styles: StyleItem[];
  platform: string;
}

/** 이름마다 `ipcMain.handle` 하나와 짝을 이룬다. 값 검증은 main의 validate.ts가 맡는다. */
export interface FittingRoomApi {
  getInitialData(): Promise<InitialData>;
  openFolderDialog(): Promise<void>;
  openRecent(dir: string): Promise<void>;
  removeRecent(dir: string): Promise<void>;
  retryOpen(): Promise<void>;
  closeProject(): Promise<void>;
  setSelecting(on: boolean): Promise<void>;
  clearSelection(): Promise<void>;
  setHighlight(scope: ApplyScope | null): Promise<void>;
  applyStyle(input: { styleId: string; scope: ApplyScope }): Promise<void>;
  /** 코드는 그대로 두고 화면에서만 보여 준다. null이면 걷어 낸다 */
  previewTweaks(tweaks: Tweaks | null): Promise<void>;
  adjustStyle(input: { tweaks: Tweaks; scope: ApplyScope }): Promise<void>;
  /** 이 PC에 설치된 에이전트 */
  findAgents(): Promise<AgentId[]>;
  setAgent(agent: AgentId): Promise<void>;
  /** 켜면 그 에이전트로 보내는 데 동의한 것으로 적는다 */
  setAssistant(input: { agent: AgentId; on: boolean }): Promise<void>;
  /** 고른 요소에 맞는 스타일을 에이전트에게 찾게 한다 */
  askStyles(input: { agent: AgentId; request: string }): Promise<AskResult>;
  cancelAsk(): Promise<void>;
  undo(): Promise<void>;
  redo(): Promise<void>;
  /** 여는 도중의 질문에 답한다. null이면 그만 연다 */
  answerQuestion(answer: string | null): Promise<void>;
  revertRecovery(id: string): Promise<void>;
  /** 바뀐 코드는 그대로 두고 알림만 지운다 */
  discardRecovery(id: string): Promise<void>;
  answerClosePrompt(decision: CloseDecision): Promise<void>;
  reloadTarget(): Promise<void>;
  setDevice(device: DeviceId): Promise<void>;
  saveLayout(layout: LayoutSettings): Promise<void>;
  /** 대상 화면이 놓일 자리. 자리가 없으면 null */
  setTargetBounds(bounds: Rect | null): Promise<void>;
  /** 대상 화면을 그림으로 찍어 돌려준다. 앱 대화상자를 위에 그릴 때 대신 보여 준다 */
  captureTarget(): Promise<string | null>;
  setTargetCovered(covered: boolean): Promise<void>;
  focusTarget(): Promise<void>;
  retryShutdown(): Promise<void>;
  forceQuit(): Promise<void>;
}

export type ApiMethod = keyof FittingRoomApi;

export const API_METHODS = [
  "getInitialData",
  "openFolderDialog",
  "openRecent",
  "removeRecent",
  "retryOpen",
  "closeProject",
  "setSelecting",
  "clearSelection",
  "setHighlight",
  "applyStyle",
  "previewTweaks",
  "adjustStyle",
  "findAgents",
  "setAgent",
  "setAssistant",
  "askStyles",
  "cancelAsk",
  "undo",
  "redo",
  "answerQuestion",
  "revertRecovery",
  "discardRecovery",
  "answerClosePrompt",
  "reloadTarget",
  "setDevice",
  "saveLayout",
  "setTargetBounds",
  "captureTarget",
  "setTargetCovered",
  "focusTarget",
  "retryShutdown",
  "forceQuit",
] as const satisfies readonly ApiMethod[];

export const channelOf = (method: ApiMethod): string => `fitting-room:${method}`;
export const EVENT_CHANNEL = "fitting-room:event";

export interface FittingRoomBridge extends FittingRoomApi {
  onEvent(listener: (event: AppEvent) => void): () => void;
}
