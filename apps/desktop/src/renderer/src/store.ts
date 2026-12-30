import type { ApplyScope, StyleItem } from "@fitting-room/contract";
import type { AppState, LogLine, Notice } from "@shared/ipc";
import { create } from "zustand";
import { api } from "./api";

const MAX_LOG_LINES = 5000;
export type BottomTab = "changes" | "logs";

interface UiState {
  app: AppState;
  styles: StyleItem[];
  platform: string;
  logs: LogLine[];
  notice: Notice | null;
  /** 사용자가 고른 적용 범위. 지금 요소에서 못 쓰면 activeScope가 대신할 범위를 고른다 */
  scope: ApplyScope;
  bottomTab: BottomTab;
  paletteOpen: boolean;
  /** 대화상자가 떠 있는 동안 대상 화면 자리에 보여 줄 그림 */
  snapshot: string | null;
  dismissedWarningFor: string | null;
}

export const useStore = create<UiState>(() => ({
  app: null as unknown as AppState, // main.tsx가 첫 렌더 전에 채운다.
  styles: [],
  platform: "",
  logs: [],
  notice: null,
  scope: "instance",
  bottomTab: "changes",
  paletteOpen: false,
  snapshot: null,
  dismissedWarningFor: null,
}));

export function activeScope({ app, scope }: UiState): ApplyScope | null {
  const scopes = app.selection?.analysis?.scopes ?? [];
  const chosen = scopes.find((item) => item.scope === scope && item.available);
  return (chosen ?? scopes.find((item) => item.available))?.scope ?? null;
}

export function appendLogs(lines: LogLine[], reset: boolean): void {
  useStore.setState((state) => ({
    logs: reset ? lines : [...state.logs, ...lines].slice(-MAX_LOG_LINES),
  }));
}

const nextPaint = () =>
  new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

let paletteTurn = 0;

/**
 * 대상 화면은 앱 화면보다 위에 그려져 대화상자를 가린다.
 * 같은 자리에 찍어 둔 그림을 먼저 깔고 대상 화면을 숨긴 다음 대화상자를 연다.
 */
export async function setPaletteOpen(open: boolean): Promise<void> {
  const turn = (paletteTurn += 1);
  if (!open) {
    useStore.setState({ paletteOpen: false });
    await api.setTargetCovered(false);
    if (turn === paletteTurn) useStore.setState({ snapshot: null });
    return;
  }
  const snapshot = await api.captureTarget().catch(() => null);
  if (turn !== paletteTurn) return;
  useStore.setState({ snapshot });
  await nextPaint();
  if (turn !== paletteTurn) return;
  await api.setTargetCovered(true);
  if (turn === paletteTurn) useStore.setState({ paletteOpen: true });
}
