import { useLayoutEffect, useRef } from "react";
import { cn } from "@/lib/utils";
import { useStore } from "@/store";

const STICK_DISTANCE = 24;

export function LogView({ className }: { className?: string }) {
  const logs = useStore((state) => state.logs);
  const ref = useRef<HTMLDivElement>(null);
  const stick = useRef(true);

  useLayoutEffect(() => {
    // 위로 올려 읽는 중이면 새 줄이 와도 끌어내리지 않는다.
    if (stick.current && ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [logs]);

  return (
    <div
      ref={ref}
      role="region"
      aria-label="실행 로그"
      tabIndex={0}
      onScroll={({ currentTarget: element }) => {
        stick.current = element.scrollHeight - element.scrollTop - element.clientHeight < STICK_DISTANCE;
      }}
      className={cn("overflow-auto bg-background px-3 py-2 font-mono text-xs leading-5 select-text", className)}
    >
      {logs.length === 0 && <p className="font-sans text-muted-foreground">아직 로그가 없습니다.</p>}
      {logs.map((entry) => (
        <div
          key={entry.id}
          className={cn("whitespace-pre-wrap [overflow-wrap:anywhere]", entry.stream === "stderr" && "text-warning")}
        >
          {entry.line}
        </div>
      ))}
    </div>
  );
}
