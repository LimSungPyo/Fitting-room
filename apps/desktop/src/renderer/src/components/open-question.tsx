import type { RunnerQuestion } from "@fitting-room/contract";
import { api } from "@/api";

/** 여는 도중 사용자가 정해야 할 것을 묻는다. 그만 열려면 아래의 취소를 누른다. */
export function OpenQuestion({ question }: { question: RunnerQuestion }) {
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
