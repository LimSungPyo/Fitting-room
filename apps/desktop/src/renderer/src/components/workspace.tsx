import { TriangleAlert, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { PanelImperativeHandle, PanelSize } from "react-resizable-panels";
import { panels } from "@/lib/panels";
import { focusRegion } from "@/lib/regions";
import { useStore } from "@/store";
import { BottomPanel } from "./bottom-panel";
import { Inspector } from "./inspector";
import { TargetArea } from "./target-area";
import { Button } from "./ui/button";
import { ResizableGroup, ResizableHandle, ResizablePanel } from "./ui/resizable";

function UncommittedWarning() {
  const project = useStore((state) => state.app.project!);
  const dismissed = useStore((state) => state.dismissedWarningFor === project.url);
  if (!project.originalHasUncommittedChanges || dismissed) return null;
  return (
    <div role="note" className="flex min-h-8 shrink-0 items-center gap-2 border-b bg-warning-surface px-3 text-xs">
      <TriangleAlert className="size-3.5 shrink-0 text-warning" />
      <p>원본에 커밋하지 않은 변경이 있습니다. 이 화면은 마지막 커밋 기준이라 그 변경이 빠져 있습니다.</p>
      <Button
        variant="ghost"
        size="icon"
        className="ml-auto size-6"
        aria-label="안내 닫기"
        onClick={() => useStore.setState({ dismissedWarningFor: project.url })}
      >
        <X />
      </Button>
    </div>
  );
}

export function Workspace() {
  // 저장된 크기는 처음 한 번만 쓴다. 이후에는 패널이 자기 크기를 관리한다.
  const [initial] = useState(() => useStore.getState().app.settings.layout);
  const layout = useRef(initial);
  const [collapsed, setCollapsed] = useState({ left: initial.leftCollapsed, bottom: initial.bottomCollapsed });
  const selectionId = useStore((state) => state.app.selection?.id);

  const registerLeft = useCallback((handle: PanelImperativeHandle | null) => panels.register("left", handle), []);
  const registerBottom = useCallback((handle: PanelImperativeHandle | null) => panels.register("bottom", handle), []);

  const onResize = (name: "left" | "bottom") => (size: PanelSize) => {
    const isCollapsed = size.inPixels < 1;
    setCollapsed((state) => (state[name] === isCollapsed ? state : { ...state, [name]: isCollapsed }));
    const sizeKey = name === "left" ? "leftWidth" : "bottomHeight";
    layout.current = {
      ...layout.current,
      [`${name}Collapsed`]: isCollapsed,
      ...(isCollapsed ? {} : { [sizeKey]: Math.round(size.inPixels) }),
    };
    panels.save(layout.current);
  };

  useEffect(() => {
    if (selectionId === undefined) return;
    // 고른 결과가 왼쪽에 나오므로 접혀 있으면 펴고 초점을 옮긴다.
    panels.expand("left");
    requestAnimationFrame(() => focusRegion("left"));
  }, [selectionId]);

  return (
    <>
      <UncommittedWarning />
      <ResizableGroup orientation="horizontal" className="min-h-0 flex-1">
        <ResizablePanel
          id="left"
          panelRef={registerLeft}
          collapsible
          collapsedSize={0}
          minSize={260}
          maxSize={520}
          defaultSize={initial.leftCollapsed ? 0 : initial.leftWidth}
          groupResizeBehavior="preserve-pixel-size"
          onResize={onResize("left")}
        >
          {!collapsed.left && <Inspector />}
        </ResizablePanel>
        <ResizableHandle aria-label="왼쪽 패널 크기" />
        <ResizablePanel id="center" minSize={320}>
          <ResizableGroup orientation="vertical">
            <ResizablePanel id="target" minSize={160}>
              <TargetArea />
            </ResizablePanel>
            <ResizableHandle aria-label="아래 패널 크기" />
            <ResizablePanel
              id="bottom"
              panelRef={registerBottom}
              collapsible
              collapsedSize={0}
              minSize={120}
              defaultSize={initial.bottomCollapsed ? 0 : initial.bottomHeight}
              groupResizeBehavior="preserve-pixel-size"
              onResize={onResize("bottom")}
            >
              {!collapsed.bottom && <BottomPanel />}
            </ResizablePanel>
          </ResizableGroup>
        </ResizablePanel>
      </ResizableGroup>
    </>
  );
}
