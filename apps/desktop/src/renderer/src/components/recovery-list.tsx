import { api } from "@/api";
import { useStore } from "@/store";
import { Button } from "./ui/button";

const savedTime = new Intl.DateTimeFormat("ko", { dateStyle: "medium", timeStyle: "short" });

export function RecoveryList() {
  const recoveries = useStore((state) => state.app.recoveries);
  if (recoveries.length === 0) return null;
  return (
    <section aria-labelledby="recovery-title" className="mb-10 border-l-2 border-warning pl-3">
      <h2 id="recovery-title" className="font-semibold">
        지난번에 바꾼 코드가 남아 있습니다
      </h2>
      <p className="mt-1 text-muted-foreground">
        앱이 갑자기 꺼졌지만 바꾼 코드는 프로젝트에 그대로 있습니다. 되돌리면 앱이 바꾼 줄만 원래대로 돌아갑니다.
      </p>
      <ul className="mt-3">
        {recoveries.map((item) => (
          <li key={item.id} className="flex items-center gap-2 border-t py-2">
            <div className="min-w-0 flex-1">
              <p>
                <span className="font-medium">{item.name}</span>
                <span className="ml-2 text-xs text-muted-foreground">
                  파일 {item.fileCount}개 · {savedTime.format(item.savedAt)}
                </span>
              </p>
              <p className="truncate text-xs text-muted-foreground" title={item.projectDir}>
                {item.projectDir}
              </p>
            </div>
            <Button variant="outline" onClick={() => void api.discardRecovery(item.id)}>
              그대로 두기
            </Button>
            <Button variant="ghost" onClick={() => void api.revertRecovery(item.id)}>
              되돌리기
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
