import type { CloseReason } from "@shared/ipc";
import { useEffect } from "react";
import { api } from "@/api";
import { showOverlay, useStore } from "@/store";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "./ui/alert-dialog";
import { Button } from "./ui/button";

const WHEN: Record<CloseReason, string> = {
  close: "프로젝트를 닫으면",
  open: "다른 프로젝트를 열면",
  quit: "앱을 끄면",
};

export function ClosePrompt() {
  const prompt = useStore((state) => state.app.closePrompt);
  const open = useStore((state) => state.overlay === "close-prompt");
  const asking = prompt !== null;

  useEffect(() => {
    if (!asking) return;
    void showOverlay("close-prompt");
    return () => void showOverlay(null);
  }, [asking]);

  if (!prompt) return null;
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && void api.answerClosePrompt("cancel")}>
      <AlertDialogContent>
        <AlertDialogTitle className="text-base font-semibold">바꾼 코드를 그대로 둘까요?</AlertDialogTitle>
        <AlertDialogDescription className="mt-2 text-muted-foreground">
          프로젝트 파일 {prompt.fileCount}개가 바뀌어 있습니다. {WHEN[prompt.reason]} 되돌리기 기록이 사라집니다. 지금
          되돌리면 앱이 바꾼 줄만 원래대로 돌아가고, 직접 고친 코드는 남습니다.
        </AlertDialogDescription>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <Button
            variant="ghost"
            className="mr-auto -ml-2.5 text-destructive hover:text-destructive"
            disabled={prompt.reverting}
            onClick={() => void api.answerClosePrompt("revert")}
          >
            되돌리고 닫기
          </Button>
          <AlertDialogCancel asChild>
            {/* 마우스로 열어도 Enter가 어느 버튼에 걸리는지 보여야 한다. */}
            <Button
              variant="outline"
              className="focus:outline-2 focus:outline-offset-1 focus:outline-ring"
              disabled={prompt.reverting}
            >
              계속 작업
            </Button>
          </AlertDialogCancel>
          <Button disabled={prompt.reverting} onClick={() => void api.answerClosePrompt("keep")}>
            그대로 두고 닫기
          </Button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
