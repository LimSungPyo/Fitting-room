import type { StyleItem } from "@fitting-room/contract";

export const fakeStyles: StyleItem[] = [
  {
    id: "outline-ink",
    kind: "button",
    name: "잉크 외곽선",
    description: "얇은 검은 선. 누르면 색이 뒤집힌다",
    className:
      "inline-flex min-h-11 items-center justify-center gap-2 rounded-none border-2 border-stone-900 bg-transparent px-6 text-sm font-semibold text-stone-900 transition-colors hover:bg-stone-900 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900 disabled:opacity-50 motion-reduce:transition-none",
    tags: ["외곽선", "각진"],
    traits: { radius: 0, height: 44, fontWeight: 600, lightness: 1, hue: "neutral", look: "outline", bordered: true, raised: false },
    source: { origin: "original" },
  },
  {
    id: "press-3d",
    kind: "button",
    name: "눌리는 버튼",
    description: "아래쪽 두께가 있어 누르면 내려간다",
    className:
      "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border-b-4 border-teal-900 bg-teal-700 px-6 text-sm font-bold text-white transition hover:bg-teal-800 active:translate-y-0.5 active:border-b-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700 disabled:opacity-50 motion-reduce:transition-none",
    tags: ["입체", "강조"],
    traits: { radius: 8, height: 44, fontWeight: 700, lightness: 0.5, hue: "green", look: "filled", bordered: true, raised: false },
    source: { origin: "original" },
  },
  {
    id: "pill-amber",
    kind: "button",
    name: "알약",
    description: "둥글고 밝은 노란색",
    className:
      "inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-amber-300 px-7 text-sm font-semibold text-stone-950 transition-colors hover:bg-amber-400 active:bg-amber-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-600 disabled:opacity-50 motion-reduce:transition-none",
    tags: ["둥근", "밝은"],
    traits: { radius: 22, height: 44, fontWeight: 600, lightness: 0.87, hue: "yellow", look: "filled", bordered: false, raised: false },
    source: { origin: "original" },
  },
];
