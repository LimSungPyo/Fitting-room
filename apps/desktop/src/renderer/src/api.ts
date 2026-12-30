import type { FittingRoomBridge } from "@shared/ipc";

declare global {
  interface Window {
    fittingRoom: FittingRoomBridge;
  }
}

export const api = window.fittingRoom;
