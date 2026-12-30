import type { LayoutSettings } from "@shared/ipc";
import type { PanelImperativeHandle } from "react-resizable-panels";
import { api } from "@/api";

type PanelName = "left" | "bottom";
const SAVE_DELAY_MS = 300;

const handles: Record<PanelName, PanelImperativeHandle | null> = { left: null, bottom: null };
let saveTimer: ReturnType<typeof setTimeout> | undefined;

/** 단축키와 명령 팔레트에서도 접고 펼 수 있게 패널 손잡이를 한곳에 모아 둔다. */
export const panels = {
  register(name: PanelName, handle: PanelImperativeHandle | null): void {
    handles[name] = handle;
  },
  toggle(name: PanelName): void {
    const handle = handles[name];
    if (handle?.isCollapsed()) handle.expand();
    else handle?.collapse();
  },
  expand(name: PanelName): void {
    if (handles[name]?.isCollapsed()) handles[name].expand();
  },
  save(layout: LayoutSettings): void {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void api.saveLayout(layout), SAVE_DELAY_MS);
  },
};
