import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { api } from "./api";
import { App } from "./app";
import { runCommand } from "./commands";
import { focusNextRegion } from "./lib/regions";
import { appendLogs, useStore } from "./store";
import "./styles.css";

const { state, logs, styles, platform } = await api.getInitialData();
useStore.setState({ app: state, logs, styles, platform });
// 화면이 다시 뜬 경우 이전 화면이 대상 화면을 가려 둔 채였을 수 있다.
void api.setTargetCovered(false);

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
      else runCommand(event.command);
      break;
  }
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
