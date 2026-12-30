import type { SessionPhase } from "@fitting-room/contract";
import { layoutTarget } from "@shared/device";
import type { DeviceId } from "@shared/ipc";
import {
  Monitor,
  MousePointerClick,
  PanelBottom,
  PanelLeft,
  RotateCw,
  Settings,
  Smartphone,
  Tablet,
  X,
} from "lucide-react";
import { api } from "@/api";
import { runCommand, shortcutOf } from "@/commands";
import { DEVICE_LABEL, PHASE_LABEL } from "@/lib/labels";
import { cn } from "@/lib/utils";
import { showOverlay, useStore } from "@/store";
import { useTargetArea } from "./target-area";
import { Button } from "./ui/button";
import { ToggleGroup, ToggleGroupItem } from "./ui/toggle-group";

const DEVICES: { id: DeviceId; Icon: typeof Monitor }[] = [
  { id: "pc", Icon: Monitor },
  { id: "tablet", Icon: Tablet },
  { id: "mobile", Icon: Smartphone },
];

function statusColor(phase: SessionPhase): string {
  if (phase === "ready") return "bg-success";
  if (phase === "failed") return "bg-destructive";
  return "bg-warning";
}

function DeviceSwitch() {
  const device = useStore((state) => state.app.settings.device);
  const area = useTargetArea((state) => state.area);
  const layout = area && layoutTarget(area, device);
  return (
    <div className="flex items-center gap-2">
      <ToggleGroup
        type="single"
        value={device}
        onValueChange={(value) => value && void api.setDevice(value as DeviceId)}
        aria-label="화면 폭"
      >
        {DEVICES.map(({ id, Icon }) => (
          <ToggleGroupItem key={id} value={id} aria-label={DEVICE_LABEL[id]} title={DEVICE_LABEL[id]}>
            <Icon />
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {layout && (
        <span className="w-24 text-xs text-muted-foreground tabular-nums">
          {layout.cssWidth}px{layout.zoom < 1 && ` · ${Math.round(layout.zoom * 100)}%`}
        </span>
      )}
    </div>
  );
}

export function TopBar() {
  const { project, selecting, target, shutdown } = useStore((state) => state.app);
  const isMac = useStore((state) => state.platform === "darwin");
  const ready = project?.phase === "ready" && !shutdown;

  return (
    <header
      data-region="topbar"
      tabIndex={-1}
      aria-label="위쪽 바"
      className={cn(
        "drag-region flex h-10 shrink-0 items-center gap-3 border-b bg-chrome pr-2 pl-3 outline-none",
        isMac && "pl-[86px]",
      )}
    >
      {!project || shutdown ? (
        <span className="text-muted-foreground">Fitting Room</span>
      ) : (
        <>
          <span className="max-w-60 truncate font-semibold" title={project.dir}>
            {project.name}
          </span>
          <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground">
            <span className={cn("size-2 rounded-full", statusColor(project.phase))} />
            {PHASE_LABEL[project.phase]}
          </span>
        </>
      )}
      {ready && (
        <>
          <span className="min-w-0 truncate font-mono text-xs text-muted-foreground select-text" data-no-drag>
            {project.url}
          </span>
          <div className="ml-auto flex shrink-0 items-center gap-1.5">
            <DeviceSwitch />
            <Button
              variant="ghost"
              size="icon"
              aria-label="대상 화면 새로 고침"
              title={`새로 고침 (${shortcutOf("reload")})`}
              onClick={() => runCommand("reload")}
            >
              <RotateCw className={cn(target.loading && "animate-spin motion-reduce:animate-none")} />
            </Button>
            <Button
              variant={selecting ? "default" : "outline"}
              aria-pressed={selecting}
              title={`선택 모드 (${shortcutOf("toggle-select")})`}
              disabled={Boolean(target.error)}
              onClick={() => runCommand("toggle-select")}
            >
              <MousePointerClick />
              {selecting ? "고르는 중" : "선택 모드"}
            </Button>
            <span className="mx-1 h-4 w-px bg-border" />
            <Button
              variant="ghost"
              size="icon"
              aria-label="왼쪽 패널 보이기/숨기기"
              title={`왼쪽 패널 (${shortcutOf("toggle-left")})`}
              onClick={() => runCommand("toggle-left")}
            >
              <PanelLeft />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label="아래 패널 보이기/숨기기"
              title={`아래 패널 (${shortcutOf("toggle-bottom")})`}
              onClick={() => runCommand("toggle-bottom")}
            >
              <PanelBottom />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label="프로젝트 닫기"
              title="프로젝트 닫기"
              onClick={() => void api.closeProject()}
            >
              <X />
            </Button>
          </div>
        </>
      )}
      {!shutdown && (
        <Button variant="ghost" size="icon" className={cn(ready ? "-ml-1.5" : "ml-auto")} aria-label="설정" title="설정" onClick={() => void showOverlay("settings")}>
          <Settings />
        </Button>
      )}
    </header>
  );
}
