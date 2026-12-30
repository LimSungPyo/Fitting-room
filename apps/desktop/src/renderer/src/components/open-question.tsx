import type { RunnerQuestion } from "@fitting-room/contract";
import { api } from "@/api";
import { Button } from "./ui/button";

/** 여는 도중 사용자가 정해야 할 것을 묻는다. 그만 열려면 아래의 취소를 누른다. */
export function OpenQuestion({ question }: { question: RunnerQuestion }) {
  if (question.type === "install") {
    return (
      <section aria-labelledby="question-title" className="mt-5 border-l-2 border-warning pl-3">
        <h2 id="question-title" className="font-semibold">
          패키지를 설치할까요?
        </h2>
        <p className="mt-1 text-muted-foreground">
          아직 패키지가 설치되지 않아 개발 서버를 띄울 수 없습니다. {question.dir}에서 이 명령을 실행합니다.
        </p>
        <p className="mt-2 font-mono text-xs select-text">{question.command}</p>
        <Button autoFocus className="mt-3" onClick={() => void api.answerQuestion("install")}>
          설치하고 열기
        </Button>
      </section>
    );
  }
  return (
    <section aria-labelledby="question-title" className="mt-5 border-l-2 border-warning pl-3">
      <h2 id="question-title" className="font-semibold">
        어느 화면을 열까요?
      </h2>
      <p className="mt-1 text-muted-foreground">이 폴더에서 프론트엔드를 {question.options.length}개 찾았습니다.</p>
      <ul className="mt-3 max-h-60 overflow-y-auto border-t">
        {question.options.map((option, index) => (
          <li key={option.dir} className="border-b">
            <button
              type="button"
              autoFocus={index === 0}
              onClick={() => void api.answerQuestion(option.dir)}
              className="flex w-full items-baseline gap-3 px-2 py-2 text-left hover:bg-muted"
            >
              <span className="min-w-0 truncate font-medium">{option.path}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{option.framework}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
