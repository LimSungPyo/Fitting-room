import { api } from "@/api";

const ORDER = ["topbar", "left", "target", "bottom"];

const regionElement = (name: string) => document.querySelector<HTMLElement>(`[data-region="${name}"]`);

export function focusRegion(name: string): boolean {
  const element = regionElement(name);
  if (!element) return false;
  if (name === "target") void api.focusTarget();
  else element.focus();
  return true;
}

/** F6으로 위쪽 바 → 왼쪽 패널 → 대상 화면 → 아래 패널을 돈다. 접힌 영역은 건너뛴다. */
export function focusNextRegion(from: "app" | "target"): void {
  const current =
    from === "target"
      ? "target"
      : (document.activeElement?.closest<HTMLElement>("[data-region]")?.dataset["region"] ?? "");
  const start = ORDER.indexOf(current);
  for (let step = 1; step <= ORDER.length; step += 1) {
    if (focusRegion(ORDER[(start + step) % ORDER.length]!)) return;
  }
}
