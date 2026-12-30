import { ClosePrompt } from "./components/close-prompt";
import { CommandPalette } from "./components/command-palette";
import { OpeningScreen } from "./components/opening-screen";
import { SettingsDialog } from "./components/settings-dialog";
import { ShutdownScreen } from "./components/shutdown-screen";
import { StartScreen } from "./components/start-screen";
import { StatusBar } from "./components/status-bar";
import { TopBar } from "./components/top-bar";
import { Workspace } from "./components/workspace";
import { useStore } from "./store";

function Screen() {
  const phase = useStore((state) => state.app.project?.phase);
  const shuttingDown = useStore((state) => state.app.shutdown !== null);
  if (shuttingDown) return <ShutdownScreen />;
  if (!phase) return <StartScreen />;
  if (phase === "ready") return <Workspace />;
  return <OpeningScreen />;
}

export function App() {
  return (
    <div className="flex h-full flex-col">
      <TopBar />
      <main className="flex min-h-0 flex-1 flex-col bg-background">
        <Screen />
      </main>
      <StatusBar />
      <CommandPalette />
      <SettingsDialog />
      <ClosePrompt />
    </div>
  );
}
