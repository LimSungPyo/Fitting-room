import type { DeviceId, Rect } from "./ipc";

/** PC는 최소 폭이다. 자리가 더 넓으면 그 폭을 그대로 쓴다. */
const CSS_WIDTH: Record<DeviceId, number> = { pc: 1280, tablet: 768, mobile: 390 };
const MIN_ZOOM = 0.25;

export interface TargetLayout {
  bounds: Rect;
  zoom: number;
  cssWidth: number;
}

/** 자리가 좁으면 페이지를 축소해서라도 기기 폭의 레이아웃을 지킨다. */
export function layoutTarget(area: Rect, device: DeviceId): TargetLayout {
  const wanted = device === "pc" ? Math.max(CSS_WIDTH.pc, area.width) : CSS_WIDTH[device];
  const zoom = Math.max(MIN_ZOOM, Math.min(1, area.width / wanted));
  const width = Math.min(area.width, Math.round(wanted * zoom));
  return {
    bounds: {
      x: area.x + Math.floor((area.width - width) / 2),
      y: area.y,
      width,
      height: area.height,
    },
    zoom,
    cssWidth: Math.round(width / zoom),
  };
}
