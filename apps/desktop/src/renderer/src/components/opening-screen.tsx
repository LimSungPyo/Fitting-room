import type { SessionPhase } from "@fitting-room/contract";
import { Check, Circle, LoaderCircle, X } from "lucide-react";
import { api } from "@/api";
import { PHASE_LABEL } from "@/lib/labels";
import { cn } from "@/lib/utils";
import { useStore } from "@/store";
import { LogView } from "./log-view";
import { OpenQuestion } from "./open-question";
import { Shortcut } from "./shortcut";
import { Button } from "./ui/button";

const STEPS: SessionPhase[] = ["checking", "installing", "starting"];
type StepStatus = "done" | "active" | "failed" | "waiting";

const STEP_ICON = {
  done: <Check className="text-success" />,
  active: <LoaderCircle className="animate-spin text-primary motion-reduce:animate-none" />,
  failed: <X className="text-destructive" />,
  waiting: <Circle className="text-border" />,
};
const STEP_TEXT: Record<StepStatus, string> = {
  done: "끝남",
  active: "진행 중",
  failed: "실패",
  waiting: "대기",
};

export function OpeningScreen() {
  const project = useStore((state) => state.app.project!);
  const failed = project.phase === "failed";
  const stopping = project.phase === "stopping";
  const current = STEPS.indexOf(failed ? (project.failedPhase ?? "checking") : project.phase);

  const statusOf = (index: number): StepStatus => {
    if (index < current) return "done";
    if (index > current) return "waiting";
    return failed ? "failed" : "active";
  };

  return (
    <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col px-6 pt-10 pb-6">
      <h1 className="text-xl font-semibold">
        {failed ? "프로젝트를 열지 못했습니다" : stopping ? "개발 서버를 끄고 있습니다" : `${project.name} 여는 중`}
      </h1>
      <p className="mt-1 truncate text-xs text-muted-foreground" title={project.dir}>
        {project.dir}
      </p>

      {failed && (
        <div role="alert" className="mt-5 border-l-2 border-destructive pl-3">
          <p className="select-text">{project.message}</p>
          <div className="mt-3 flex gap-2">
            <Button autoFocus onClick={() => void api.retryOpen()}>
              다시 시도
            </Button>
            <Button variant="outline" onClick={() => void api.openFolderDialog()}>
              다른 폴더 열기
              <Shortcut command="open-folder" />
            </Button>
            <Button variant="ghost" onClick={() => void api.closeProject()}>
              처음으로
            </Button>
          </div>
        </div>
      )}

      {current >= 0 && (
        <ol className="mt-5 flex flex-col gap-2" aria-label="진행 단계">
          {STEPS.map((phase, index) => {
            const status = statusOf(index);
            return (
              <li
                key={phase}
                aria-current={status === "active" ? "step" : undefined}
                className={cn("flex items-center gap-2 [&_svg]:size-4", status === "waiting" && "text-muted-foreground")}
              >
                {STEP_ICON[status]}
                <span className={cn(status === "active" && "font-medium")}>{PHASE_LABEL[phase]}</span>
                <span className="sr-only">{STEP_TEXT[status]}</span>
                {status === "active" && <span className="text-muted-foreground">{project.message}</span>}
              </li>
            );
          })}
        </ol>
      )}

      {project.question && <OpenQuestion question={project.question} />}

      <LogView className="mt-5 min-h-0 flex-1 rounded border" />
      {!failed && !stopping && (
        <Button variant="outline" className="mt-3 self-start" onClick={() => void api.closeProject()}>
          취소
        </Button>
      )}
    </div>
  );
}
