import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useStore } from "@/store";
import { Shortcut } from "./shortcut";

/** 떠다니는 알림은 대상 화면에 가려지므로 알림을 모두 이 줄에 보여 준다. */
export function StatusBar() {
  const shuttingDown = useStore((state) => state.app.shutdown !== null);
  const notice = useStore((state) => (shuttingDown ? null : state.notice));
  const isError = notice?.tone === "error";
  return (
    <footer className="flex h-7 shrink-0 items-center gap-3 border-t bg-chrome px-3 text-xs text-muted-foreground">
      <p
        role="status"
        aria-live={isError ? "assertive" : "polite"}
        title={notice?.text}
        className={cn("min-w-0 truncate select-text", isError && "text-destructive")}
      >
        {notice?.text}
      </p>
      {isError && (
        <button
          type="button"
          aria-label="알림 지우기"
          className="shrink-0 hover:text-foreground"
          onClick={() => useStore.setState({ notice: null })}
        >
          <X className="size-3.5" />
        </button>
      )}
      {!shuttingDown && (
        <span className="ml-auto shrink-0">
          명령 팔레트 <Shortcut command="palette" />
        </span>
      )}
    </footer>
  );
}
