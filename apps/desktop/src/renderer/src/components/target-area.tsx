import type { Rect } from "@shared/ipc";
import { layoutTarget } from "@shared/device";
import { useEffect, useRef } from "react";
import { create } from "zustand";
import { api } from "@/api";
import { shortcutOf } from "@/commands";
import { useStore } from "@/store";
import { Button } from "./ui/button";

export const useTargetArea = create<{ area: Rect | null }>(() => ({ area: null }));

function publishArea(area: Rect | null): void {
  useTargetArea.setState({ area });
  void api.setTargetBounds(area);
}

/** 대상 화면(WebContentsView)이 놓일 빈자리. 실제 화면은 main이 이 자리에 맞춰 위에 그린다. */
export function TargetArea() {
  const ref = useRef<HTMLDivElement>(null);
  const { target, selecting, settings } = useStore((state) => state.app);
  const snapshot = useStore((state) => state.snapshot);
  const area = useTargetArea((state) => state.area);

  useEffect(() => {
    const element = ref.current!;
    const measure = () => {
      const rect = element.getBoundingClientRect();
      publishArea({
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => {
      observer.disconnect();
      publishArea(null);
    };
  }, []);

  const width = area && layoutTarget(area, settings.device).bounds.width;
  return (
    <section
      data-region="target"
      aria-label="대상 화면"
      className="flex h-full min-h-0 flex-col bg-canvas"
    >
      {selecting && (
        <p className="flex h-7 shrink-0 items-center justify-center bg-selected px-3 text-xs">
          바꿀 요소를 클릭하세요. 키보드로는 Tab으로 옮기고 Enter로 고릅니다. 취소는 Esc나{" "}
          {shortcutOf("toggle-select")}
        </p>
      )}
      <div ref={ref} className="relative min-h-0 flex-1">
        {snapshot && width && (
          <img src={snapshot} alt="" className="absolute inset-y-0 left-1/2 h-full -translate-x-1/2" style={{ width }} />
        )}
        {target.error && (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center" role="alert">
            <p>{target.error}</p>
            <Button variant="outline" onClick={() => void api.reloadTarget()}>
              다시 불러오기
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}
