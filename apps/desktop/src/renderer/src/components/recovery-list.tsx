import type { RecoveryItem } from "@shared/ipc";
import { useState } from "react";
import { api } from "@/api";
import { useStore } from "@/store";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "./ui/alert-dialog";
import { Button } from "./ui/button";

const savedTime = new Intl.DateTimeFormat("ko", { dateStyle: "medium", timeStyle: "short" });

export function RecoveryList() {
  const recoveries = useStore((state) => state.app.recoveries);
  const [discarding, setDiscarding] = useState<RecoveryItem | null>(null);
  if (recoveries.length === 0) return null;
  return (
    <section aria-labelledby="recovery-title" className="mb-10 border-l-2 border-warning pl-3">
      <h2 id="recovery-title" className="font-semibold">
        지난번에 저장하지 않은 변경이 있습니다
      </h2>
      <p className="mt-1 text-muted-foreground">
        앱이 갑자기 꺼져 작업용 사본은 지워지지만 변경은 남겨 두었습니다. 패치 파일로 저장하면 원본에 적용할 수 있습니다.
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
              <p className="truncate text-xs text-muted-foreground" title={item.originalDir}>
                {item.originalDir}
              </p>
            </div>
            <Button variant="outline" onClick={() => void api.saveRecovery(item.id)}>
              파일로 저장
            </Button>
            <Button variant="ghost" onClick={() => setDiscarding(item)}>
              버리기
            </Button>
          </li>
        ))}
      </ul>
      <AlertDialog open={discarding !== null} onOpenChange={(open) => !open && setDiscarding(null)}>
        <AlertDialogContent>
          <AlertDialogTitle className="text-base font-semibold">남겨 둔 변경을 버릴까요?</AlertDialogTitle>
          <AlertDialogDescription className="mt-2 text-muted-foreground">
            {discarding?.name}에서 바꾼 파일 {discarding?.fileCount}개의 변경이 지워지고 되살릴 수 없습니다.
          </AlertDialogDescription>
          <div className="mt-5 flex justify-end gap-2">
            <AlertDialogCancel asChild>
              <Button variant="outline" className="focus:outline-2 focus:outline-offset-1 focus:outline-ring">
                남겨 두기
              </Button>
            </AlertDialogCancel>
            <Button
              variant="ghost"
              className="text-destructive hover:text-destructive"
              onClick={() => {
                if (discarding) void api.discardRecovery(discarding.id);
                setDiscarding(null);
              }}
            >
              변경 버리기
            </Button>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
