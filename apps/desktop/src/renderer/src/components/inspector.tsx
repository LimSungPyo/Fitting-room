import type { ApplyScope, SourceLocation, StyleItem } from "@fitting-room/contract";
import type { SelectionState } from "@shared/ipc";
import { Crosshair, MousePointerClick, X } from "lucide-react";
import { useId } from "react";
import type { ReactNode } from "react";
import { api } from "@/api";
import { runCommand } from "@/commands";
import { KIND_LABEL, locationLabel, scopeLabel } from "@/lib/labels";
import { cn } from "@/lib/utils";
import { activeScope, useStore } from "@/store";
import { Shortcut } from "./shortcut";
import { AgentSwitch, AskNote, StyleSearch, useFound } from "./style-search";
import { TweakPanel } from "./tweak-panel";
import { Button } from "./ui/button";
import { RadioGroup, RadioGroupItem } from "./ui/radio-group";

const UNSURE_BELOW = 0.6;

function EmptyInspector() {
  const selecting = useStore((state) => state.app.selecting);
  return (
    <div className="p-4">
      <h2 className="font-semibold">고른 요소가 없습니다</h2>
      <p className="mt-1.5 text-muted-foreground">
        선택 모드를 켜고 오른쪽 화면에서 버튼을 클릭하면 바꿀 수 있는 스타일이 여기에 나옵니다.
      </p>
      <Button className="mt-4" variant={selecting ? "outline" : "default"} onClick={() => runCommand("toggle-select")}>
        <MousePointerClick />
        {selecting ? "선택 취소" : "요소 고르기"}
        <Shortcut command="toggle-select" />
      </Button>
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </>
  );
}

function Location({ value }: { value: SourceLocation | null }) {
  if (!value) return <span className="text-muted-foreground">찾지 못함</span>;
  const label = locationLabel(value);
  return (
    <span className="block font-mono text-xs leading-5 [overflow-wrap:anywhere] select-text">{label}</span>
  );
}

function Summary({ selection }: { selection: SelectionState }) {
  const { picked, analysis } = selection;
  const name = analysis?.componentName;
  return (
    <section className="border-b p-3">
      <div className="flex items-start gap-2">
        <h2 className="min-w-0 flex-1 font-semibold [overflow-wrap:anywhere]">
          {KIND_LABEL[picked.kind]}
          {picked.text && <span className="font-normal"> ‘{picked.text.slice(0, 60)}’</span>}
        </h2>
        <Button
          variant="ghost"
          size="icon"
          className="-mt-1 -mr-1 size-6"
          aria-label="선택 해제"
          title="선택 해제"
          onClick={() => void api.clearSelection()}
        >
          <X />
        </Button>
      </div>
      {picked.kind !== "unknown" && picked.confidence < UNSURE_BELOW && (
        <p className="mt-1 text-xs text-warning">종류를 확실히 알 수 없어 추정한 결과입니다.</p>
      )}
      {analysis && (
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
          <Row label="컴포넌트">
            {name ?? "직접 쓴 태그"}
            {analysis.currentVariant && <span className="text-muted-foreground"> · {analysis.currentVariant}</span>}
          </Row>
          <Row label="정의">
            <Location value={analysis.definition} />
          </Row>
          <Row label="쓴 곳">
            <Location value={analysis.usage} />
          </Row>
        </dl>
      )}
    </section>
  );
}

function ScopePicker({ selection }: { selection: SelectionState }) {
  const id = useId();
  const value = useStore(activeScope);
  const highlighted = useStore((state) => state.app.highlighted);
  const highlighting = highlighted !== null;
  const scopes = selection.analysis?.scopes ?? [];

  const reasons = new Set(scopes.map((option) => (option.available ? null : option.reason)));
  const sharedReason = reasons.size === 1 ? [...reasons][0] : null;
  if (sharedReason) {
    // 모든 범위가 같은 이유로 막혔으면 같은 문장을 세 번 되풀이하지 않는다.
    return (
      <section className="border-b p-3">
        <h3 className="mb-1.5 text-xs font-semibold text-muted-foreground">적용 범위</h3>
        <p>{sharedReason}</p>
      </section>
    );
  }

  const choose = (scope: ApplyScope) => {
    useStore.setState({ scope });
    if (highlighting) void api.setHighlight(scope);
  };

  return (
    <section className="border-b p-3">
      <div className="mb-1.5 flex h-6 items-center justify-between">
        <h3 id={id} className="text-xs font-semibold text-muted-foreground">
          적용 범위
        </h3>
        <Button
          variant="ghost"
          className="-mr-1 h-6 px-1.5 text-xs"
          aria-pressed={highlighting}
          disabled={!value}
          onClick={() => void api.setHighlight(highlighting ? null : value)}
        >
          <Crosshair />
          화면에 표시
        </Button>
      </div>
      <RadioGroup aria-labelledby={id} value={value ?? ""} onValueChange={(next) => choose(next as ApplyScope)}>
        {scopes.map((option) => (
          <div key={option.scope} className="flex items-start gap-2 py-1">
            <RadioGroupItem
              id={`${id}-${option.scope}`}
              value={option.scope}
              disabled={!option.available}
              aria-describedby={option.available ? undefined : `${id}-${option.scope}-reason`}
              className="mt-0.5"
            />
            <div className="min-w-0 flex-1">
              <label
                htmlFor={`${id}-${option.scope}`}
                className={cn("flex justify-between gap-2", !option.available && "text-muted-foreground")}
              >
                {scopeLabel(option.scope, selection.picked.kind)}
                {option.available && <span className="text-muted-foreground tabular-nums">{option.usageCount}곳</span>}
              </label>
              {!option.available && (
                <p id={`${id}-${option.scope}-reason`} className="text-xs text-muted-foreground">
                  {option.reason ?? "이 요소에는 쓸 수 없는 범위입니다."}
                </p>
              )}
            </div>
          </div>
        ))}
      </RadioGroup>
      {highlighting && (
        <p role="status" className="mt-1 text-xs text-muted-foreground">
          {highlighted > 0 ? `이 화면에 ${highlighted}곳 표시` : "이 화면에는 쓴 곳이 없습니다."}
        </p>
      )}
    </section>
  );
}

function StyleRow({ style, sample, scope }: { style: StyleItem; sample: string; scope: ApplyScope | null }) {
  const busy = useStore((state) => state.app.busy !== null);
  const applied = useStore((state) => state.app.applied?.styleId === style.id);
  const disabled = !scope || busy;
  const apply = () => {
    if (scope && !busy) void api.applyStyle({ styleId: style.id, scope });
  };
  return (
    // 화면 밖의 미리보기는 그리지 않아, 스타일이 많아도 느려지지 않는다
    <li className={cn("relative border-b [contain-intrinsic-size:auto_138px] [content-visibility:auto]", applied && "bg-selected", !scope && "opacity-50")}>
      <button
        type="button"
        aria-label={`${style.name} 적용`}
        aria-current={applied || undefined}
        aria-disabled={disabled}
        onClick={apply}
        className="absolute inset-0 hover:bg-muted/50"
      />
      <div className="pointer-events-none relative px-3 py-2.5">
        <div className="flex min-h-16 items-center justify-center overflow-hidden rounded-sm bg-stone-100 p-2.5" data-preview>
          {/* 마우스를 올리고 누를 때의 모양도 볼 수 있게 진짜 버튼으로 둔다. 키보드는 바깥 버튼을 쓴다. */}
          <button
            type="button"
            tabIndex={-1}
            aria-hidden
            onClick={apply}
            className="pointer-events-auto max-w-full text-stone-900"
          >
            <span className={style.className}>{sample}</span>
          </button>
        </div>
        <p className="mt-1.5 flex items-baseline gap-2">
          <span className="font-medium">{style.name}</span>
          {applied && <span className="text-xs text-muted-foreground">적용됨</span>}
        </p>
        <p className="text-xs text-muted-foreground">{style.description}</p>
      </div>
    </li>
  );
}

function StyleList({ selection }: { selection: SelectionState }) {
  const styles = useStore((state) => state.styles);
  const scope = useStore(activeScope);
  const { kind, text } = selection.picked;
  const matching = styles.filter((style) => style.kind === kind);
  const found = useFound(matching, selection);
  return (
    <section>
      <div className="flex min-h-7 items-center justify-between px-3 pt-3 pb-2">
        <h3 className="text-xs font-semibold text-muted-foreground">
          스타일{matching.length > 0 && ` ${found.length === matching.length ? "" : `${found.length}/`}${matching.length}개`}
        </h3>
        {matching.length > 0 && <AgentSwitch />}
      </div>
      {matching.length === 0 ? (
        <p className="px-3 pb-3 text-muted-foreground">
          {kind === "unknown"
            ? "무엇인지 알 수 없는 요소라 보여 줄 스타일이 없습니다. 버튼을 골라 보세요."
            : `${KIND_LABEL[kind]}에 맞는 스타일이 아직 없습니다.`}
        </p>
      ) : (
        <>
          {!scope && selection.analysis?.scopes.some((option) => option.available) && (
            <p className="px-3 pb-2">위에서 적용 범위를 먼저 고르세요.</p>
          )}
          <StyleSearch canCompare={selection.picked.look !== undefined} selectionId={selection.id} />
          <AskNote />
          {found.length === 0 && <p className="px-3 pb-3 text-muted-foreground">맞는 스타일이 없습니다. 조건을 줄여 보세요.</p>}
          <ul aria-label="스타일">
            {found.map((style) => (
              <StyleRow key={style.id} style={style} sample={text.slice(0, 20) || "버튼"} scope={scope} />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

export function Inspector() {
  const selection = useStore((state) => state.app.selection);
  return (
    <aside
      data-region="left"
      tabIndex={-1}
      aria-label="고른 요소"
      className="h-full overflow-y-auto bg-background outline-none"
    >
      {!selection ? (
        <EmptyInspector />
      ) : (
        <>
          <Summary selection={selection} />
          {selection.error && (
            <div role="alert" className="m-3 border-l-2 border-destructive pl-3">
              <p className="select-text">{selection.error}</p>
              <Button variant="outline" className="mt-2" onClick={() => runCommand("reload")}>
                화면 새로 고침
              </Button>
            </div>
          )}
          {!selection.analysis && !selection.error && (
            <p className="p-3 text-muted-foreground">코드를 찾고 있습니다…</p>
          )}
          {selection.analysis && (
            <>
              <ScopePicker selection={selection} />
              <TweakPanel key={selection.id} selection={selection} />
              <StyleList selection={selection} />
            </>
          )}
        </>
      )}
    </aside>
  );
}
