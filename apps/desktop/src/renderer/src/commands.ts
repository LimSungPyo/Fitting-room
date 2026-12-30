import type { CommandId, DeviceId } from "@shared/ipc";
import { api } from "./api";
import { DEVICE_LABEL } from "./lib/labels";
import { panels } from "./lib/panels";
import { focusNextRegion } from "./lib/regions";
import { activeScope, showOverlay, useStore } from "./store";

export interface AppCommand {
  id: string;
  label: string;
  /** Mod는 macOS에서 ⌘, 그 밖에서는 Ctrl */
  keys?: string;
  enabled(): boolean;
  run(): void;
}

const app = () => useStore.getState().app;
const isReady = () => app().project?.phase === "ready";
const always = () => true;

const shortcutCommands: Record<CommandId, Omit<AppCommand, "id">> = {
  "open-folder": {
    label: "폴더 열기",
    keys: "Mod+O",
    enabled: always,
    run: () => void api.openFolderDialog(),
  },
  "toggle-select": {
    label: "선택 모드 켜기/끄기",
    keys: "Mod+Shift+C",
    enabled: () => isReady() && !app().target.error,
    run: () => void api.setSelecting(!app().selecting),
  },
  undo: { label: "되돌리기", keys: "Mod+Z", enabled: () => app().canUndo && !app().busy, run: () => void api.undo() },
  redo: { label: "다시 하기", keys: "Mod+Shift+Z", enabled: () => app().canRedo && !app().busy, run: () => void api.redo() },
  palette: {
    label: "명령 팔레트",
    keys: "Mod+Shift+P",
    enabled: always,
    run: () => void showOverlay(useStore.getState().overlay ? null : "palette"),
  },
  "toggle-left": { label: "왼쪽 패널 보이기/숨기기", keys: "Mod+B", enabled: isReady, run: () => panels.toggle("left") },
  "toggle-bottom": { label: "아래 패널 보이기/숨기기", keys: "Mod+J", enabled: isReady, run: () => panels.toggle("bottom") },
  "focus-next": { label: "다음 영역으로 초점 이동", keys: "F6", enabled: isReady, run: () => focusNextRegion("app") },
  reload: { label: "대상 화면 새로 고침", keys: "Mod+R", enabled: isReady, run: () => void api.reloadTarget() },
};

const deviceCommand = (device: DeviceId): AppCommand => ({
  id: `device-${device}`,
  label: `화면 폭: ${DEVICE_LABEL[device]}`,
  enabled: isReady,
  run: () => void api.setDevice(device),
});

const openTab = (bottomTab: "changes" | "logs") => {
  panels.expand("bottom");
  useStore.setState({ bottomTab });
};

export const commands: AppCommand[] = [
  ...Object.entries(shortcutCommands).map(([id, command]) => ({ id, ...command })),
  deviceCommand("pc"),
  deviceCommand("tablet"),
  deviceCommand("mobile"),
  { id: "show-changes", label: "코드 변경 보기", enabled: isReady, run: () => openTab("changes") },
  { id: "show-logs", label: "실행 로그 보기", enabled: isReady, run: () => openTab("logs") },
  {
    id: "save-patch",
    label: "패치 저장",
    enabled: () => isReady() && app().changes.length > 0 && !app().busy,
    run: () => void api.savePatch(),
  },
  {
    id: "highlight",
    label: "사용된 곳 표시 켜기/끄기",
    enabled: () => activeScope(useStore.getState()) !== null,
    run: () => void api.setHighlight(app().highlighted !== null ? null : activeScope(useStore.getState())),
  },
  {
    id: "clear-selection",
    label: "선택 해제",
    enabled: () => app().selection !== null,
    run: () => void api.clearSelection(),
  },
  { id: "close-project", label: "프로젝트 닫기", enabled: isReady, run: () => void api.closeProject() },
];

export function runCommand(id: CommandId): void {
  const command = shortcutCommands[id];
  if (command.enabled() && !app().shutdown && !app().closePrompt) command.run();
}

export function keysLabel(keys: string, platform: string): string {
  if (platform !== "darwin") return keys.replace("Mod", "Ctrl");
  return keys.replace("Shift+", "⇧").replace("Mod+", "⌘").replace(/^⌘⇧/, "⇧⌘");
}

export const shortcutOf = (id: CommandId): string =>
  keysLabel(shortcutCommands[id].keys ?? "", useStore.getState().platform);
