import type { ApplyScope, StyleItem } from "@fitting-room/contract";
import { activeAgent, isAsking } from "@shared/agents";
import type { AgentId } from "@shared/agents";
import type { AppState, LogLine, Notice } from "@shared/ipc";
import { NO_FILTER, type StyleFilter } from "@shared/style-filter";
import { create } from "zustand";
import { api } from "./api";

const MAX_LOG_LINES = 5000;
export type Overlay = "palette" | "settings" | "close-prompt";
export type BottomTab = "changes" | "logs";

/** 에이전트에게 물어 받은 결과 */
export type Ask = { request: string; selectionId: number } & ({ status: "asking" } | { status: "failed"; message: string } | { status: "done"; ids: string[]; reason: string });

interface UiState {
  app: AppState;
  styles: StyleItem[];
  platform: string;
  logs: LogLine[];
  notice: Notice | null;
  /** 사용자가 고른 적용 범위. 지금 요소에서 쓸 수 있는지는 activeScope가 판단한다 */
  scope: ApplyScope;
  filter: StyleFilter;
  ask: Ask | null;
  /** 이 PC에 설치된 에이전트 */
  agents: AgentId[];
  /** 켜기 전에 무엇을 보내는지 알리는 중인지 */
  explaining: boolean;
  /** 세부 조절 칸을 펼쳤는지 */
  tweaking: boolean;
  bottomTab: BottomTab;
  overlay: Overlay | null;
  /** 대화상자가 떠 있는 동안 대상 화면 자리에 보여 줄 그림 */
  snapshot: string | null;
  dismissedNoticeFor: string | null;
}

export const useStore = create<UiState>(() => ({
  app: null as unknown as AppState, // main.tsx가 첫 렌더 전에 채운다.
  styles: [],
  platform: "",
  logs: [],
  notice: null,
  scope: "instance",
  filter: NO_FILTER,
  ask: null,
  agents: [],
  explaining: false,
  tweaking: false,
  bottomTab: "changes",
  overlay: null,
  snapshot: null,
  dismissedNoticeFor: null,
}));

/** 고른 범위를 못 쓰면 null. 말없이 다른 범위로 바꾸면 뜻하지 않은 버튼까지 고칠 수 있다. */
export function activeScope({ app, scope }: UiState): ApplyScope | null {
  const scopes = app.selection?.analysis?.scopes ?? [];
  return scopes.some((item) => item.scope === scope && item.available) ? scope : null;
}

export async function loadAgents(): Promise<void> {
  useStore.setState({ agents: await api.findAgents().catch(() => []) });
}

export const currentAgent = ({ agents, app }: UiState) => activeAgent(agents, app.settings.assistant);
/** 문장으로 찾는 모드인지 */
export const isAskMode = (state: UiState) => isAsking(currentAgent(state), state.app.settings.assistant);

export function appendLogs(lines: LogLine[], reset: boolean): void {
  useStore.setState((state) => ({
    logs: reset ? lines : [...state.logs, ...lines].slice(-MAX_LOG_LINES),
  }));
}

const nextPaint = () =>
  new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

let overlayTurn = 0;

/**
 * 대상 화면은 앱 화면보다 위에 그려져 대화상자를 가린다.
 * 같은 자리에 찍어 둔 그림을 먼저 깔고 대상 화면을 숨긴 다음 대화상자를 연다.
 */
export async function showOverlay(overlay: Overlay | null): Promise<void> {
  const turn = (overlayTurn += 1);
  if (!overlay) {
    useStore.setState({ overlay: null });
    await api.setTargetCovered(false);
    if (turn === overlayTurn) useStore.setState({ snapshot: null });
    return;
  }
  if (useStore.getState().overlay) {
    // 이미 다른 대화상자가 떠 있으면 대상 화면은 비켜나 있다.
    useStore.setState({ overlay });
    return;
  }
  const snapshot = await api.captureTarget().catch(() => null);
  if (turn !== overlayTurn) return;
  useStore.setState({ snapshot });
  await nextPaint();
  if (turn !== overlayTurn) return;
  await api.setTargetCovered(true);
  if (turn === overlayTurn) useStore.setState({ overlay });
}
