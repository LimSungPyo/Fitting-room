import { contrastOf, FULL_RADIUS } from "@fitting-room/contract";
import type { ApplyScope, Shape, TweakProp, Tweaks } from "@fitting-room/contract";
import type { SelectionState } from "@shared/ipc";
import { ChevronRight, TriangleAlert } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { api } from "@/api";
import { cn } from "@/lib/utils";
import { activeScope, useStore } from "@/store";

type LengthProp = Exclude<TweakProp, "borderColor" | "background" | "color">;
type ColorProp = Exclude<TweakProp, LengthProp>;

const LENGTHS: { prop: LengthProp; label: string; min: number; max: number; step?: number }[] = [
  { prop: "paddingX", label: "좌우 여백", min: 0, max: 48 },
  { prop: "paddingY", label: "위아래 여백", min: 0, max: 32 },
  { prop: "fontSize", label: "글자 크기", min: 10, max: 32 },
  { prop: "fontWeight", label: "글자 굵기", min: 100, max: 900, step: 100 },
  { prop: "borderWidth", label: "테두리 두께", min: 0, max: 8 },
  { prop: "radius", label: "모서리 둥글기", min: 0, max: 24 },
];
const COLORS: { prop: ColorProp; label: string }[] = [
  { prop: "borderColor", label: "테두리 색" },
  { prop: "background", label: "바탕색" },
  { prop: "color", label: "글자색" },
];
/** 화살표 키를 이어서 누르는 동안에는 한 번에 모아 적는다 */
const KEY_PAUSE_MS = 500;

/** 움직이는 동안은 화면에서만 보여 주고, 손을 떼면 코드에 적는다 */
function useTweaks(scope: ApplyScope | null) {
  const [draft, setDraft] = useState<Tweaks>({});
  const latest = useRef<Tweaks>({});
  const frame = useRef(0);
  const timer = useRef(0);

  const update = (next: Tweaks) => {
    latest.current = next;
    setDraft(next);
  };
  const commit = async () => {
    clearTimeout(timer.current);
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    const tweaks = latest.current;
    if (!scope || Object.keys(tweaks).length === 0) return;
    await api.adjustStyle({ tweaks, scope }).catch(() => undefined);
    // 적는 동안 더 움직였으면 그 값은 남긴다
    const rest = Object.fromEntries(Object.entries(latest.current).filter(([prop, value]) => tweaks[prop as TweakProp] !== value));
    update(rest);
  };
  const change = (patch: Tweaks) => {
    update({ ...latest.current, ...patch });
    frame.current ||= requestAnimationFrame(() => {
      frame.current = 0;
      void api.previewTweaks(latest.current);
    });
  };
  const later = () => {
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void commit(), KEY_PAUSE_MS);
  };
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      cancelAnimationFrame(frame.current);
    },
    [],
  );
  return { draft, change, commit, later };
}

type Controls = ReturnType<typeof useTweaks>;

function LengthRow({ id, item, shape, reason, controls }: { id: string; item: (typeof LENGTHS)[number]; shape: Shape; reason: string | undefined; controls: Controls }) {
  const { prop, label, min, step = 1 } = item;
  const byKey = useRef(false);
  const value = controls.draft[prop] ?? shape[prop];
  // 지금 값이 범위를 넘으면 범위를 넓혀, 손대지 않은 값이 줄어들어 보이지 않게 한다
  const max = Math.max(item.max, shape[prop] === FULL_RADIUS ? 0 : shape[prop]);
  const full = prop === "radius";
  const top = full ? max + 1 : max;
  const shown = value === FULL_RADIUS ? "완전히" : prop === "fontWeight" ? String(value) : `${value}px`;
  const ref = useRef<HTMLInputElement>(null);
  const settle = useRef(() => {});
  settle.current = () => (byKey.current ? controls.later() : void controls.commit());
  // React의 onChange는 움직일 때마다 불린다. 손을 뗀 때는 브라우저의 change로만 알 수 있다
  useEffect(() => {
    const input = ref.current!;
    const onChange = () => settle.current();
    input.addEventListener("change", onChange);
    return () => input.removeEventListener("change", onChange);
  }, []);
  return (
    <div className={cn("grid h-7 grid-cols-[84px_1fr_44px] items-center gap-2", reason && "opacity-50")}>
      <label htmlFor={id}>{label}</label>
      <input
        ref={ref}
        id={id}
        type="range"
        min={Math.min(min, shape[prop])}
        max={top}
        step={step}
        disabled={!!reason}
        title={reason}
        value={value === FULL_RADIUS ? top : value}
        aria-valuetext={shown}
        onPointerDown={() => (byKey.current = false)}
        onKeyDown={() => (byKey.current = true)}
        onBlur={() => void controls.commit()}
        onChange={(event) => {
          const next = Number(event.target.value);
          controls.change({ [prop]: full && next === top ? FULL_RADIUS : next });
        }}
        className="min-w-0 accent-primary"
      />
      <output htmlFor={id} className="text-right text-xs text-muted-foreground tabular-nums">
        {shown}
      </output>
    </div>
  );
}

function ColorRow({ id, prop, label, shape, backdrop, reason, controls }: { id: string; prop: ColorProp; label: string; shape: Shape; backdrop: string; reason: string | undefined; controls: Controls }) {
  const value = controls.draft[prop] ?? shape[prop];
  const ref = useRef<HTMLInputElement>(null);
  const settle = useRef(() => {});
  settle.current = () => void controls.commit();
  useEffect(() => {
    const input = ref.current!;
    const onChange = () => settle.current();
    input.addEventListener("change", onChange);
    return () => input.removeEventListener("change", onChange);
  }, []);
  return (
    <div className={cn("grid h-7 grid-cols-[84px_1fr] items-center gap-2", reason && "opacity-50")}>
      <label htmlFor={id}>{label}</label>
      <span className="flex items-center gap-2">
        <input
          ref={ref}
          id={id}
          type="color"
          disabled={!!reason}
          title={reason}
          value={value ?? backdrop}
          onChange={(event) => controls.change({ [prop]: event.target.value })}
          className="h-6 w-10 shrink-0 rounded-sm border bg-transparent p-0.5"
        />
        <span className="font-mono text-xs text-muted-foreground">{value ?? "없음"}</span>
      </span>
    </div>
  );
}

function Contrast({ shape, backdrop }: { shape: Shape; backdrop: string }) {
  const ratio = contrastOf(shape.color, shape.background ?? backdrop);
  // 큰 글자는 차이가 조금 작아도 읽힌다(WCAG AA)
  const large = shape.fontSize >= 24 || (shape.fontSize >= 19 && shape.fontWeight >= 700);
  const wanted = large ? 3 : 4.5;
  const low = ratio < wanted;
  return (
    <p role="status" className={cn("mt-1.5 flex gap-1.5 text-xs text-warning", !low && "hidden")}>
      {low && (
        <>
          <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>
            글자가 바탕색에 묻혀 읽기 어려울 수 있습니다. 대비 {(Math.floor(ratio * 10) / 10).toFixed(1)}, 권장 {wanted} 이상
          </span>
        </>
      )}
    </p>
  );
}

function Controls({ selection, shape }: { selection: SelectionState; shape: Shape }) {
  const id = useId();
  const scope = useStore(activeScope);
  const controls = useTweaks(scope);
  const locked = selection.analysis?.scopes.find((option) => option.scope === scope)?.locked ?? {};
  const backdrop = selection.picked.backdrop ?? "#ffffff";
  const now = { ...shape, ...controls.draft };
  const reasonOf = (prop: TweakProp) => {
    if (!scope) return "적용 범위를 먼저 고르세요.";
    if (prop === "borderColor" && now.borderWidth === 0) return "테두리 두께를 먼저 올리세요.";
    return locked[prop];
  };
  return (
    <div className="px-3 pb-3">
      {LENGTHS.map((item) => (
        <LengthRow key={item.prop} id={`${id}-${item.prop}`} item={item} shape={shape} reason={reasonOf(item.prop)} controls={controls} />
      ))}
      {COLORS.map(({ prop, label }) => (
        <ColorRow key={prop} id={`${id}-${prop}`} prop={prop} label={label} shape={shape} backdrop={backdrop} reason={reasonOf(prop)} controls={controls} />
      ))}
      {selection.picked.text && <Contrast shape={now} backdrop={backdrop} />}
      {[...new Set(scope ? Object.values(locked) : ["적용 범위를 먼저 고르세요."])].map((reason) => (
        <p key={reason} className="mt-1.5 text-xs text-muted-foreground">
          {reason}
        </p>
      ))}
    </div>
  );
}

export function TweakPanel({ selection }: { selection: SelectionState }) {
  const id = useId();
  const open = useStore((state) => state.tweaking);
  const { kind, shape } = selection.picked;
  if (kind !== "button" || !selection.analysis?.scopes.some((option) => option.available)) return null;
  return (
    <section className="border-b">
      <h3>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => useStore.setState({ tweaking: !open })}
          className="flex h-9 w-full items-center gap-1 px-2 text-xs font-semibold text-muted-foreground hover:bg-muted/50"
        >
          <ChevronRight className={cn("size-3.5", open && "rotate-90")} aria-hidden />
          세부 조절
          <span className="ml-auto pr-1 font-normal">크기 · 테두리 · 색</span>
        </button>
      </h3>
      <div id={id} hidden={!open}>
        {open &&
          (shape ? (
            <Controls selection={selection} shape={shape} />
          ) : (
            <p className="px-3 pb-3 text-muted-foreground">화면이 바뀌어 지금 모양을 알 수 없습니다. 버튼을 다시 골라 주세요.</p>
          ))}
      </div>
    </section>
  );
}
