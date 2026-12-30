import type { ApplyScope, ComponentKind, SessionPhase, SourceLocation } from "@fitting-room/contract";
import type { DeviceId } from "@shared/ipc";

export const KIND_LABEL: Record<ComponentKind, string> = {
  button: "버튼",
  link: "링크",
  input: "입력창",
  badge: "배지",
  card: "카드",
  unknown: "알 수 없는 요소",
};

export function scopeLabel(scope: ApplyScope, kind: ComponentKind): string {
  if (scope === "variant") return "같은 종류 전부";
  const noun = kind === "unknown" ? "요소" : KIND_LABEL[kind];
  return scope === "instance" ? `이 ${noun}만` : `모든 ${noun}`;
}

export const PHASE_LABEL: Record<SessionPhase, string> = {
  checking: "프로젝트 확인",
  installing: "패키지 확인",
  starting: "개발 서버 시작",
  ready: "실행 중",
  stopping: "정리 중",
  stopped: "멈춤",
  failed: "실패",
};

export const DEVICE_LABEL: Record<DeviceId, string> = { pc: "PC", tablet: "태블릿", mobile: "모바일" };

export const locationLabel = (location: SourceLocation): string => `${location.file}:${location.line}`;
