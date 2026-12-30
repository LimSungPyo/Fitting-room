import type { StyleItem } from "@fitting-room/contract";
import { adapted } from "./adapted.ts";
import { collection } from "./collection.ts";

// 끈 상태에서는 hover·active도 막아야 색이 바뀌지 않는다
const DISABLED = "disabled:pointer-events-none disabled:opacity-50";
const MOTION = "motion-reduce:transition-none";

function button(
  id: string,
  name: string,
  description: string,
  tags: string[],
  classes: string[],
): StyleItem {
  return {
    id,
    kind: "button",
    name,
    description,
    className: [...classes, DISABLED, MOTION].join(" "),
    tags,
    source: { origin: "original" },
  };
}

const originals: StyleItem[] = [
  button("mono", "모노", "장식 없이 옅은 회색 면만 남긴 조용한 버튼", ["미니멀", "차분한"], [
    "cursor-pointer rounded-md bg-stone-200 px-4 py-2 text-sm font-medium text-stone-900",
    "transition-colors duration-150 hover:bg-stone-300 active:bg-stone-400",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900",
  ]),
  button("hairline", "헤어라인", "가는 테두리만 있다가 올리면 색이 뒤집히는 버튼", ["외곽선", "단정한"], [
    "cursor-pointer rounded-sm border border-stone-900 bg-transparent px-6 py-2.5 text-sm font-normal tracking-wide text-stone-900",
    "transition-colors duration-200 hover:bg-stone-900 hover:text-white active:bg-stone-700 active:text-white",
    "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-stone-900",
  ]),
  button("frost", "서리 유리", "뒤 배경이 흐리게 비치는 어두운 유리 버튼", ["글래스", "반투명"], [
    "cursor-pointer rounded-2xl border border-white/30 bg-slate-800/75 px-6 py-3 text-sm font-medium text-white shadow-lg inset-shadow-sm inset-shadow-white/40 backdrop-blur-md",
    "transition duration-200 hover:bg-slate-800/85 active:bg-slate-900/95",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-600",
  ]),
  button("keycap", "키캡", "누르면 키보드처럼 아래로 들어가는 입체 버튼", ["3D", "눌림"], [
    "cursor-pointer rounded-xl bg-sky-700 px-6 py-3 text-base font-bold text-white shadow-[0_6px_0_#0c4a6e]",
    "transition-all duration-100 hover:bg-sky-800 active:translate-y-1 active:shadow-[0_2px_0_#0c4a6e]",
    "focus-visible:outline-3 focus-visible:outline-offset-8 focus-visible:outline-sky-700 motion-reduce:active:translate-none",
  ]),
  button("sunset", "노을", "주황에서 장밋빛으로 번지는 따뜻한 버튼", ["그라데이션", "따뜻한"], [
    "cursor-pointer rounded-lg bg-linear-to-r from-orange-700 to-rose-700 px-6 py-3 text-sm font-semibold text-white shadow-md shadow-rose-700/30",
    "transition duration-200 hover:from-orange-800 hover:to-rose-800 hover:shadow-lg active:from-orange-900 active:to-rose-900",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-700",
  ]),
  button("neon", "네온", "어두운 바탕에서 라임빛이 새어 나오는 버튼", ["네온", "어두운"], [
    "cursor-pointer rounded-md border border-lime-400 bg-zinc-950 px-6 py-2.5 font-mono text-sm font-semibold tracking-wider text-lime-300 shadow-[0_0_14px_#a3e63599]",
    "transition duration-200 hover:bg-lime-300 hover:text-zinc-950 hover:shadow-[0_0_28px_#a3e635] active:bg-lime-400 active:text-zinc-950",
    "focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-lime-600",
  ]),
  button("brutal", "브루탈", "굵은 테두리와 딱딱한 그림자를 가진 거친 버튼", ["브루탈리즘", "강한"], [
    "cursor-pointer rounded-none border-3 border-black bg-yellow-300 px-6 py-3 text-base font-black text-black uppercase shadow-[6px_6px_0_#000]",
    "transition-all duration-100 hover:translate-0.5 hover:shadow-[4px_4px_0_#000] active:translate-1.5 active:shadow-none",
    "focus-visible:outline-3 focus-visible:outline-offset-3 focus-visible:outline-blue-700 motion-reduce:hover:translate-none motion-reduce:active:translate-none",
  ]),
  button("clay", "점토", "바탕에서 부드럽게 솟았다가 누르면 파이는 버튼", ["소프트", "뉴모피즘"], [
    "cursor-pointer rounded-3xl bg-stone-100 px-7 py-3.5 text-sm font-semibold text-stone-700 shadow-[6px_6px_14px_#c9c4be,-6px_-6px_14px_#ffffff]",
    "transition-shadow duration-200 hover:text-stone-950 hover:shadow-[3px_3px_8px_#c9c4be,-3px_-3px_8px_#ffffff]",
    "active:shadow-[inset_4px_4px_8px_#c9c4be,inset_-4px_-4px_8px_#ffffff]",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-600",
  ]),
  button("capsule", "캡슐", "양 끝이 완전히 둥근 짙은 초록 버튼", ["알약형", "산뜻한"], [
    "cursor-pointer rounded-full bg-emerald-800 px-8 py-3 text-sm font-semibold text-emerald-50",
    "transition duration-150 hover:bg-emerald-900 active:scale-95 active:bg-emerald-950",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-800 motion-reduce:active:scale-none",
  ]),
  button("inkline", "밑줄", "면 없이 굵은 밑줄로만 눈에 띄는 글자 버튼", ["밑줄", "텍스트"], [
    "cursor-pointer rounded-none bg-transparent px-1 py-2 text-base font-medium text-stone-900 underline decoration-amber-500 decoration-2 underline-offset-8",
    "transition-all duration-150 hover:text-amber-800 hover:decoration-4 active:text-amber-950",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700",
  ]),
];

export const definitions: StyleItem[] = [...originals, ...adapted, ...collection];
