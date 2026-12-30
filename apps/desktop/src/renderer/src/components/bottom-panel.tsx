import { diffLines } from "diff";
import type { FileChange } from "@shared/ipc";
import { FileDown, Redo2, Undo2 } from "lucide-react";
import { lazy, Suspense, useMemo, useState } from "react";
import { api } from "@/api";
import { runCommand, shortcutOf } from "@/commands";
import { cn } from "@/lib/utils";
import { useStore } from "@/store";
import type { BottomTab } from "@/store";
import { LogView } from "./log-view";
import { Button } from "./ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";

const DiffView = lazy(() => import("./diff-view"));

function countLines({ before, after }: FileChange): { added: number; removed: number } {
  const total = { added: 0, removed: 0 };
  for (const part of diffLines(before, after)) {
    if (part.added) total.added += part.count;
    if (part.removed) total.removed += part.count;
  }
  return total;
}

function Changes() {
  const changes = useStore((state) => state.app.changes);
  const [chosen, setChosen] = useState<string | null>(null);
  const files = useMemo(() => changes.map((change) => ({ change, ...countLines(change) })), [changes]);
  const current = changes.find((change) => change.file === chosen) ?? changes[0];

  if (!current) {
    return (
      <p className="p-3 text-muted-foreground">
        아직 바뀐 코드가 없습니다. 스타일을 적용하면 바뀐 줄이 여기에 나옵니다.
      </p>
    );
  }
  return (
    <div className="flex h-full">
      <ul aria-label="바뀐 파일" className="w-52 shrink-0 overflow-y-auto border-r py-1">
        {files.map(({ change, added, removed }) => (
          <li key={change.file}>
            <button
              type="button"
              aria-current={change === current || undefined}
              title={change.file}
              onClick={() => setChosen(change.file)}
              className={cn(
                "flex w-full items-center gap-2 px-3 py-1 text-left text-xs hover:bg-muted",
                change === current && "bg-selected hover:bg-selected",
              )}
            >
              {/* 경로가 길면 앞쪽을 줄여 파일 이름이 보이게 한다. */}
              <span className="min-w-0 flex-1 truncate font-mono [direction:rtl]">
                <bdi>{change.file}</bdi>
              </span>
              <span className="text-success tabular-nums">+{added}</span>
              <span className="text-destructive tabular-nums">−{removed}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="min-w-0 flex-1">
        <Suspense fallback={<p className="p-3 text-muted-foreground">비교 화면을 준비하고 있습니다…</p>}>
          <DiffView change={current} />
        </Suspense>
      </div>
    </div>
  );
}

export function BottomPanel() {
  const tab = useStore((state) => state.bottomTab);
  const { changes, canUndo, canRedo, busy } = useStore((state) => state.app);
  return (
    <Tabs
      value={tab}
      onValueChange={(value) => useStore.setState({ bottomTab: value as BottomTab })}
      data-region="bottom"
      tabIndex={-1}
      className="flex h-full flex-col bg-background outline-none"
    >
      <div className="flex h-8 shrink-0 items-center border-b bg-chrome pr-1.5">
        <TabsList aria-label="아래 패널">
          <TabsTrigger value="changes">
            코드 변경{changes.length > 0 && <span className="tabular-nums">{changes.length}</span>}
          </TabsTrigger>
          <TabsTrigger value="logs">실행 로그</TabsTrigger>
        </TabsList>
        <div className="ml-auto flex gap-0.5">
          <Button
            variant="ghost"
            className="h-6 text-xs"
            disabled={changes.length === 0 || busy !== null}
            title="바뀐 코드를 git apply로 적용할 수 있는 파일로 저장"
            onClick={() => void api.savePatch()}
          >
            <FileDown />
            패치 저장
          </Button>
          <Button
            variant="ghost"
            className="h-6 text-xs"
            disabled={!canUndo || busy !== null}
            title={`되돌리기 (${shortcutOf("undo")})`}
            onClick={() => runCommand("undo")}
          >
            <Undo2 />
            되돌리기
          </Button>
          <Button
            variant="ghost"
            className="h-6 text-xs"
            disabled={!canRedo || busy !== null}
            title={`다시 하기 (${shortcutOf("redo")})`}
            onClick={() => runCommand("redo")}
          >
            <Redo2 />
            다시 하기
          </Button>
        </div>
      </div>
      <TabsContent value="changes" className="min-h-0 flex-1 outline-none">
        <Changes />
      </TabsContent>
      <TabsContent value="logs" className="flex min-h-0 flex-1 outline-none">
        <LogView className="min-w-0 flex-1" />
      </TabsContent>
    </Tabs>
  );
}
