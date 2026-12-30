import { contextBridge, ipcRenderer } from "electron";
import { API_METHODS, channelOf, EVENT_CHANNEL } from "../shared/ipc";
import type { AppEvent, FittingRoomApi, FittingRoomBridge } from "../shared/ipc";

const methods = Object.fromEntries(
  API_METHODS.map((method) => [
    method,
    (input?: unknown) => ipcRenderer.invoke(channelOf(method), input),
  ]),
) as unknown as FittingRoomApi;

const bridge: FittingRoomBridge = {
  ...methods,
  onEvent(listener: (event: AppEvent) => void) {
    const handler = (_: unknown, event: AppEvent) => listener(event);
    ipcRenderer.on(EVENT_CHANNEL, handler);
    return () => void ipcRenderer.removeListener(EVENT_CHANNEL, handler);
  },
};

contextBridge.exposeInMainWorld("fittingRoom", bridge);
