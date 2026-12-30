import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { api } from "./api";
import { App } from "./app";
import { runCommand } from "./commands";
import { focusNextRegion } from "./lib/regions";
import { appendLogs, loadAgents, useStore } from "./store";
import "./styles.css";

/** 글을 쓰는 중의 되돌리기는 코드가 아니라 글자를 되돌린다 */
function editText({ command, from }: { command: string; from: "app" | "target" }): boolean {
  if (from !== "app" || (command !== "undo" && command !== "redo") || !(document.activeElement instanceof HTMLInputElement)) return false;
  if (document.activeElement.type !== "text") return false;
  document.execCommand(command);
  return true;
}

const { state, logs, styles, platform } = await api.getInitialData();
useStore.setState({ app: state, logs, styles, platform });
// 화면이 다시 뜬 경우 이전 화면이 대상 화면을 가려 둔 채였을 수 있다.
void api.setTargetCovered(false);
void loadAgents();

api.onEvent((event) => {
  switch (event.type) {
    case "state":
      useStore.setState({ app: event.state });
      break;
    case "logs":
      appendLogs(event.lines, event.reset);
      break;
    case "notice":
      useStore.setState({ notice: event.notice });
      break;
    case "command":
      if (event.command === "focus-next") focusNextRegion(event.from);
      else if (!editText(event)) runCommand(event.command);
      break;
  }
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
