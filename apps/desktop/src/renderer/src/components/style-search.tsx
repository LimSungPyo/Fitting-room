import type { Hue, StyleItem } from "@fitting-room/contract";
import type { SelectionState } from "@shared/ipc";
import { currentLook, filterStyles, NO_FILTER, OPPOSITE } from "@shared/style-filter";
import type { Comparison, Shape, StyleFilter } from "@shared/style-filter";
import { LoaderCircle, Search, Sparkles, X } from "lucide-react";
import { ToggleGroup } from "radix-ui";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { api } from "@/api";
import { cn } from "@/lib/utils";
import { useStore } from "@/store";
import { Button } from "./ui/button";

const COMPARISON_LABEL: Record<Comparison, string> = {
  rounder: "더 둥글게", squarer: "더 각지게", bigger: "더 크게", smaller: "더 작게", darker: "더 어둡게", lighter: "더 밝게",
};
const SHAPE_LABEL: Record<Shape, string> = { filled: "채움", gradient: "그라데이션", outline: "외곽선", text: "글자만", raised: "그림자" };
const HUE: Record<Hue, { label: string; dot: string }> = {
  neutral: { label: "무채색", dot: "bg-neutral-500" },
  red: { label: "빨강", dot: "bg-red-600" },
  orange: { label: "주황", dot: "bg-orange-500" },
  yellow: { label: "노랑", dot: "bg-yellow-400" },
  green: { label: "초록", dot: "bg-green-600" },
  blue: { label: "파랑", dot: "bg-blue-600" },
  purple: { label: "보라", dot: "bg-violet-600" },
  pink: { label: "분홍", dot: "bg-pink-500" },
};
const entries = <K extends string, V>(record: Record<K, V>) => Object.entries(record) as [K, V][];

const setFilter = (patch: Partial<StyleFilter>) => useStore.setState(({ filter }) => ({ filter: { ...filter, ...patch } }));

export function useFound(styles: StyleItem[], { picked }: SelectionState): StyleItem[] {
  const filter = useStore((state) => state.filter);
  const ask = useStore((state) => state.ask);
  const appliedId = useStore((state) => state.app.applied?.styleId);
  const base = ask?.status === "done" ? ask.ids.flatMap((id) => styles.find((style) => style.id === id) ?? []) : styles;
  // 물어본 문장으로 이름까지 찾으면 언제나 비게 된다
  const effective = ask?.status === "done" ? { ...filter, text: "" } : filter;
  return filterStyles(base, effective, currentLook(picked, styles.find((style) => style.id === appliedId)));
}

function stopAsking() {
  if (useStore.getState().ask?.status === "asking") void api.cancelAsk();
  useStore.setState({ ask: null });
}

async function askClaude() {
  const request = useStore.getState().filter.text.trim();
  if (!request) return;
  const selectionId = useStore.getState().app.selection?.id ?? 0;
  const turn = { request, selectionId, status: "asking" as const };
  useStore.setState({ ask: turn });
  const result = await api.askStyles(request).catch((): { ok: false; message: string } => ({ ok: false, message: "Claude에게 묻지 못했습니다." }));
  if (useStore.getState().ask !== turn) return;
  if (result.ok) useStore.setState({ ask: { ...turn, status: "done", ids: result.ids, reason: result.reason } });
  else useStore.setState({ ask: result.message ? { ...turn, status: "failed", message: result.message } : null });
}

/** 묶음마다 Tab으로 한 번만 멈추고, 안에서는 화살표로 옮긴다 */
function Chips<T extends string>({ label, value, onChange, children }: { label: string; value: T[]; onChange: (next: T[]) => void; children: ReactNode }) {
  return (
    <ToggleGroup.Root type="multiple" aria-label={label} value={value} onValueChange={(next) => onChange(next as T[])} className="mt-1.5 flex flex-wrap items-center gap-1">
      {children}
    </ToggleGroup.Root>
  );
}

function Chip({ value, label, children }: { value: string; label?: string; children: ReactNode }) {
  return (
    <ToggleGroup.Item
      value={value}
      aria-label={label}
      title={label}
      className={cn(
        "flex h-6 items-center justify-center rounded-full border px-2 text-xs hover:bg-muted data-[state=on]:border-primary data-[state=on]:bg-selected data-[state=on]:font-medium",
        label && "w-6 px-0",
      )}
    >
      {children}
    </ToggleGroup.Item>
  );
}

function AssistantConsent({ onClose }: { onClose: () => void }) {
  return (
    <div role="group" aria-label="Claude로 찾기" className="mt-2 rounded-md border p-2.5 text-xs">
      <p>이 PC에 설치된 Claude Code로 문장에 맞는 스타일을 찾습니다.</p>
      <p className="mt-1 text-muted-foreground">
        입력한 문장, 스타일 목록, 고른 버튼의 크기와 밝기가 Anthropic으로 전송되고 내 Claude 사용량이 줄어듭니다. 프로젝트 코드는 보내지 않습니다.
      </p>
      <div className="mt-2 flex gap-2">
        <Button className="h-7" onClick={() => void api.setAssistant(true).then(onClose)}>
          켜기
        </Button>
        <Button className="h-7" variant="ghost" onClick={onClose}>
          나중에
        </Button>
      </div>
    </div>
  );
}

export function StyleSearch({ canCompare, selectionId }: { canCompare: boolean; selectionId: number }) {
  const filter = useStore((state) => state.filter);
  const ask = useStore((state) => state.ask);
  const enabled = useStore((state) => state.app.settings.assistant);
  const [available, setAvailable] = useState(false);
  const [explaining, setExplaining] = useState(false);
  useEffect(() => {
    void api.isAssistantAvailable().then(setAvailable, () => setAvailable(false));
  }, []);
  // "지금보다 둥근"처럼 물은 답은 다른 요소를 고르면 맞지 않는다
  useEffect(() => {
    const { ask: asked } = useStore.getState();
    if (asked && asked.selectionId !== selectionId) stopAsking();
  }, [selectionId]);
  const { comparisons, hues, shapes, text } = filter;
  const canAsk = available && enabled;
  const isFiltered = ask !== null || text !== "" || comparisons.length + hues.length + shapes.length > 0;

  return (
    <div role="search" aria-label="스타일 찾기" className="border-b px-3 pb-3">
      <form
        className="flex gap-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          if (canAsk) void askClaude();
        }}
      >
        <div className="relative min-w-0 flex-1">
          <Search aria-hidden className="absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            type="text"
            maxLength={300}
            value={text}
            aria-label={canAsk ? "스타일 이름이나 원하는 느낌" : "스타일 이름"}
            placeholder={canAsk ? "이름, 또는 원하는 느낌을 문장으로" : "이름이나 분류로 찾기"}
            onChange={(event) => {
              if (ask) stopAsking();
              setFilter({ text: event.target.value });
            }}
            className="h-8 w-full rounded-md border bg-transparent pr-2 pl-7 select-text"
          />
        </div>
        {available && (
          <Button
            type={canAsk ? "submit" : "button"}
            variant="outline"
            className="h-8 px-2"
            disabled={canAsk && (!text.trim() || ask?.status === "asking")}
            title={canAsk ? "Claude로 찾기 (Enter)" : "Claude로 찾기 켜기"}
            onClick={canAsk ? undefined : () => setExplaining(true)}
          >
            {ask?.status === "asking" ? <LoaderCircle className="animate-spin motion-reduce:animate-none" /> : <Sparkles />}
            {canAsk ? "찾기" : "Claude"}
          </Button>
        )}
      </form>
      {explaining && !enabled && <AssistantConsent onClose={() => setExplaining(false)} />}

      {canCompare && (
        <Chips
          label="지금과 견주기"
          value={comparisons}
          onChange={(next) => {
            const added = next.find((item) => !comparisons.includes(item));
            setFilter({ comparisons: added ? next.filter((item) => item !== OPPOSITE[added]) : next });
          }}
        >
          {entries(COMPARISON_LABEL).map(([id, label]) => (
            <Chip key={id} value={id}>
              {label}
            </Chip>
          ))}
        </Chips>
      )}
      <Chips label="모양" value={shapes} onChange={(next) => setFilter({ shapes: next })}>
        {entries(SHAPE_LABEL).map(([id, label]) => (
          <Chip key={id} value={id}>
            {label}
          </Chip>
        ))}
      </Chips>
      <div className="flex flex-wrap items-center justify-between gap-1">
        <Chips label="색" value={hues} onChange={(next) => setFilter({ hues: next })}>
          {entries(HUE).map(([id, { label, dot }]) => (
            <Chip key={id} value={id} label={label}>
              <span aria-hidden className={cn("size-3 rounded-full", dot)} />
            </Chip>
          ))}
        </Chips>
        {isFiltered && (
          <Button
            variant="ghost"
            className="mt-1.5 h-6 px-1.5 text-xs"
            onClick={() => {
              stopAsking();
              useStore.setState({ filter: NO_FILTER });
            }}
          >
            <X />
            조건 지우기
          </Button>
        )}
      </div>
      {canAsk && !isFiltered && (
        <button type="button" className="mt-2 text-xs text-muted-foreground underline underline-offset-2" onClick={() => void api.setAssistant(false)}>
          Claude로 찾기 끄기
        </button>
      )}
    </div>
  );
}

/** 물어본 결과를 알린다. 목록이 왜 줄었는지 알 수 있어야 한다 */
export function AskNote() {
  const ask = useStore((state) => state.ask);
  if (!ask) return null;
  return (
    <div role="status" className="flex items-start gap-2 border-b px-3 py-2 text-xs">
      <Sparkles aria-hidden className="mt-0.5 size-3.5 shrink-0" />
      <p className={cn("min-w-0 flex-1", ask.status === "failed" && "text-destructive")}>
        {ask.status === "asking" && "Claude가 찾고 있습니다…"}
        {ask.status === "failed" && ask.message}
        {ask.status === "done" && (ask.ids.length > 0 ? ask.reason : `맞는 스타일이 없습니다. ${ask.reason}`)}
      </p>
      <Button variant="ghost" size="icon" className="-my-0.5 size-5" aria-label={ask.status === "asking" ? "그만 찾기" : "Claude 결과 지우기"} onClick={stopAsking}>
        <X />
      </Button>
    </div>
  );
}
