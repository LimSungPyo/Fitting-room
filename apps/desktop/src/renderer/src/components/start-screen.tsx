import { FolderOpen, X } from "lucide-react";
import { api } from "@/api";
import { useStore } from "@/store";
import { RecoveryList } from "./recovery-list";
import { Shortcut } from "./shortcut";
import { Button } from "./ui/button";

export function StartScreen() {
  const recents = useStore((state) => state.app.recents);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-xl px-6 pt-[14vh] pb-10">
        <RecoveryList />
        <h1 className="text-xl font-semibold">프로젝트 열기</h1>
        <p className="mt-1.5 text-muted-foreground">
          React 프로젝트 폴더를 고르면 개발 서버를 띄워 화면을 보여 줍니다. 백엔드가 필요하면 먼저 켜 두세요.
          스타일을 적용하면 그 폴더의 코드가 바로 바뀝니다.
        </p>
        <Button size="lg" className="mt-5" onClick={() => void api.openFolderDialog()}>
          <FolderOpen />
          폴더 열기
          <Shortcut command="open-folder" />
        </Button>

        <h2 className="mt-10 mb-2 text-xs font-semibold text-muted-foreground">최근 프로젝트</h2>
        {recents.length === 0 ? (
          <p className="border-t py-3 text-muted-foreground">아직 연 프로젝트가 없습니다.</p>
        ) : (
          <ul className="border-t">
            {recents.map((recent) => (
              <li key={recent.dir} className="group flex items-center border-b">
                <button
                  type="button"
                  disabled={recent.missing}
                  onClick={() => void api.openRecent(recent.dir)}
                  className="flex min-w-0 flex-1 items-baseline gap-3 px-2 py-2 text-left hover:bg-muted disabled:opacity-50 disabled:hover:bg-transparent"
                >
                  <span className="shrink-0 font-medium">{recent.name}</span>
                  <span className="truncate text-xs text-muted-foreground" title={recent.dir}>
                    {recent.missing ? `폴더를 찾을 수 없음 · ${recent.dir}` : recent.dir}
                  </span>
                </button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`${recent.name}을(를) 최근 목록에서 지우기`}
                  title="목록에서 지우기"
                  onClick={() => void api.removeRecent(recent.dir)}
                >
                  <X />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
