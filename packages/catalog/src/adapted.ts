import type { StyleItem } from "@fitting-room/contract";

/**
 * 공개된 라이브러리의 버튼을 옮긴 것. 한 요소만으로 그릴 수 있게 덧댄 층을 빼고,
 * 글자가 잘 읽히도록 색을 조정했다. 저작권 표시는 THIRD-PARTY-NOTICES.md에 있다.
 */
const SOURCES = {
  radix: ["https://github.com/radix-ui/themes/blob/main/packages/radix-ui-themes/src/components/_internal/base-button.css", "MIT"],
  origin: ["https://github.com/origin-space/originui/blob/main/apps/ui/registry/default/ui/button.tsx", "MIT"],
  primer: ["https://github.com/primer/css/blob/main/src/buttons/button.scss", "MIT"],
  heroui: ["https://github.com/heroui-inc/heroui/blob/HEAD/packages/storybook/.storybook/stories/themes/arcade/components/button.css", "Apache-2.0"],
  kokonut: ["https://github.com/kokonut-labs/kokonutui/blob/main/components/kokonutui/liquid-glass-button.tsx", "MIT"],
  buttons: ["https://github.com/alexwolfe/Buttons/blob/HEAD/scss/types/_raised.scss", "Apache-2.0"],
  slab: ["https://github.com/alexwolfe/Buttons/blob/HEAD/scss/types/_3d.scss", "Apache-2.0"],
  win98: ["https://github.com/jdan/98.css/blob/main/style.css", "MIT"],
  winxp: ["https://github.com/botoxparty/XP.css/blob/HEAD/themes/XP/_buttons.scss", "MIT"],
  win7: ["https://github.com/khang-nd/7.css/blob/HEAD/gui/_button.scss", "MIT"],
  nes: ["https://github.com/nostalgic-css/NES.css/blob/HEAD/scss/elements/buttons.scss", "MIT"],
} as const;

const shadow = (...layers: string[]) => `shadow-[${layers.join(",").replaceAll(" ", "_")}]`;

/** 위쪽 모서리에 빛이 맺히고 누르면 안으로 들어가는 버튼 */
const lit = (base: string, hover: string) =>
  `rounded-md px-4 py-2.5 text-sm font-medium bg-[${base}] text-white hover:bg-[${hover}] active:bg-[${hover}] ` +
  `${shadow("inset 0 0 0 1px #00000026", "inset 0 -2px 1px #00000014", "inset 0 2px 1px -1px #ffffff73", "0 1px 2px #00000026")} ` +
  `active:${shadow("inset 0 0 0 1px #00000033", "inset 0 3px 3px #00000033")}`;
const key = (face: string, over: string) =>
  `rounded-xl border-2 border-[#1e1d2d] px-5 py-2 text-sm font-semibold bg-[${face}] text-[#1e1d2d] hover:bg-[${over}] active:bg-[${over}] ` +
  `${shadow("0 3px 0 #1e1d2d")} active:translate-y-0.75 active:shadow-none motion-reduce:active:translate-none`;
const slab = (face: string, over: string, side: string) =>
  `rounded-sm px-6 py-2.5 text-base font-medium bg-[${face}] text-white hover:bg-[${over}] active:bg-[${over}] ` +
  `${shadow(`0 7px 0 ${side}`, "0 8px 3px #0000004d")} active:translate-y-1.25 active:${shadow(`0 2px 0 ${side}`, "0 3px 3px #00000033")} motion-reduce:active:translate-none`;
const satin = (top: string, bottom: string, deep: string) =>
  `rounded-md border border-[${bottom}] px-6 py-2.5 text-sm font-medium bg-[linear-gradient(${top},${bottom})] text-white ` +
  `hover:bg-[linear-gradient(${bottom},${deep})] active:bg-[linear-gradient(${deep},${deep})] ` +
  `${shadow("inset 0 1px 0 #ffffff4d", "0 1px 2px #00000026")} active:${shadow("inset 0 1px 3px #00000033")}`;
const pixel = (face: string, over: string, side: string) =>
  `rounded-none border-4 border-[#212529] px-4 py-1.5 text-base font-mono font-bold bg-[${face}] text-[#212529] hover:bg-[${over}] active:bg-[${over}] ` +
  `${shadow(`inset -4px -4px ${side}`)} hover:${shadow(`inset -6px -6px ${side}`)} active:${shadow(`inset 4px 4px ${side}`)}`;

type Row = [id: string, name: string, description: string, tags: string, source: keyof typeof SOURCES, look: string, focus: string];

const ROWS: Row[] = [
  ["litindigo", "빛 맺힌 남색", "윗면에 빛이 맺힌 정교한 남색 버튼", "입체 정교한 업무용", "radix", lit("#3e63dd", "#3358d4"), "[#8da4ef]"],
  ["litjade", "빛 맺힌 옥색", "윗면에 빛이 맺힌 정교한 옥색 버튼", "입체 정교한 산뜻한", "radix", lit("#1b7a62", "#176b56"), "[#56ba9f]"],
  ["litruby", "빛 맺힌 루비", "윗면에 빛이 맺힌 정교한 루비색 버튼", "입체 정교한 강조", "radix", lit("#ca244d", "#b71f45"), "[#e592a3]"],
  ["litiris", "빛 맺힌 붓꽃", "윗면에 빛이 맺힌 정교한 보랏빛 버튼", "입체 정교한 차분한", "radix", lit("#5b5bd6", "#5151cd"), "[#9b9ef0]"],
  ["graphite", "흑연", "위쪽에 머리카락 같은 빛줄기가 있는 짙은 버튼", "정교한 어두운 미니멀", "origin", `rounded-[10px] border border-[#262626] px-3.5 py-2 text-sm font-medium bg-[#262626] text-[#fafafa] ${shadow("inset 0 1px #ffffff29", "0 1px 2px #2626263d")} hover:bg-[#3a3a3a] active:bg-[#303030] active:${shadow("inset 0 1px #00000014")}`, "[#a1a1a1]"],
  ["letterhead", "편지지", "옅은 그림자를 깐 작고 단정한 흰 버튼", "정교한 밝은 미니멀 업무용", "origin", `rounded-[10px] border border-black/10 bg-clip-padding px-3.5 py-2 text-sm font-medium bg-white text-[#262626] ${shadow("0 1px 2px #0000000d")} hover:bg-[#fafafa] active:bg-[#f5f5f5] active:shadow-none`, "[#a1a1a1]"],
  ["leaf", "잎사귀", "가는 테두리로 다듬은 또렷한 초록 버튼", "정교한 업무용 자연", "primer", `rounded-md border border-[#1f232826] px-4 py-1.5 text-sm font-semibold bg-[#1a7f37] text-white ${shadow("0 1px 1px #1f23280f", "0 1px 3px #1f23280f")} hover:bg-[#187733] active:bg-[#166e30] active:${shadow("inset 0 1px 0 #002d114d")}`, "[#0969da]"],
  ["pewter", "백랍", "옅은 회색을 가늘게 두른 기본 버튼", "정교한 업무용 밝은", "primer", `rounded-md border border-[#d1d9e0] px-4 py-1.5 text-sm font-medium bg-[#f6f8fa] text-[#25292e] ${shadow("0 1px 0 #1f23280a")} hover:bg-[#eff2f5] active:bg-[#e6eaef] active:${shadow("inset 0 1px 0 #1f23280a")}`, "[#0969da]"],
  ["coinorange", "주황 자판", "진한 테두리를 두른 만화 같은 주황 버튼", "3D 눌림 귀여운 외곽선", "heroui", key("#fa8927", "#fb9a45"), "[#6f5bd0]"],
  ["coingreen", "초록 자판", "진한 테두리를 두른 만화 같은 초록 버튼", "3D 눌림 귀여운 외곽선", "heroui", key("#56d57b", "#70dd90"), "[#6f5bd0]"],
  ["coinyellow", "노란 자판", "진한 테두리를 두른 만화 같은 노란 버튼", "3D 눌림 귀여운 밝은", "heroui", key("#f6c835", "#f8d358"), "[#6f5bd0]"],
  ["liquid", "물방울", "흐린 물방울처럼 두께가 비치는 알약 버튼", "글래스 알약형 밝은 정교한", "kokonut", `rounded-full px-6 py-2.5 text-sm font-medium bg-white/65 text-black backdrop-blur-md backdrop-saturate-[1.7] ${shadow("0 0 0 0.5px #0000001f", "0 1px 2px #0000000f", "0 10px 28px -6px #00000033", "inset 0 1px 0 #ffffffcc", "inset 0 -10px 14px -10px #00000024")} hover:bg-white/75 active:bg-white/55`, "neutral-700"],
  ["slabblue", "파란 두부", "두께가 두툼한 파란 버튼. 누르면 납작해진다", "3D 눌림 강한 각진", "slab", slab("#0b72c4", "#0a68b3", "#07508a"), "[#0b72c4]"],
  ["slabviolet", "보라 두부", "두께가 두툼한 보라 버튼. 누르면 납작해진다", "3D 눌림 강한 화려한", "slab", slab("#675cd6", "#5b50cb", "#41379e"), "[#675cd6]"],
  ["satinviolet", "보라 새틴", "비단처럼 위아래 빛이 다른 보라 버튼", "그라데이션 입체 부드러운", "buttons", satin("#6d62e2", "#665ce6", "#5347cf"), "[#665ce6]"],
  ["satinrose", "장미 새틴", "비단처럼 위아래 빛이 다른 장미색 버튼", "그라데이션 입체 따뜻한", "buttons", satin("#d8323f", "#c4212e", "#a91a26"), "[#c4212e]"],
  ["retrogray", "구십년대", "옛 컴퓨터 창에 있던 회색 볼록 버튼", "레트로 각진 고전적인", "win98", `rounded-none px-4 py-1.5 text-xs font-normal bg-[#c0c0c0] text-[#0a0a0a] ${shadow("inset -1px -1px #0a0a0a", "inset 1px 1px #ffffff", "inset -2px -2px #808080", "inset 2px 2px #dfdfdf")} hover:bg-[#c8c8c8] active:bg-[#c0c0c0] active:${shadow("inset -1px -1px #ffffff", "inset 1px 1px #0a0a0a", "inset -2px -2px #dfdfdf", "inset 2px 2px #808080")}`, "[#0a0a0a]"],
  ["retrocream", "이천년대", "올리면 호박색 띠가 도는 크림색 대화창 버튼", "레트로 그라데이션 고전적인", "winxp", `rounded-[3px] border border-[#003c74] px-4 py-1.5 text-xs font-normal bg-[linear-gradient(180deg,#ffffff_0%,#ecebe5_86%,#d8d0c4_100%)] text-[#1a1a1a] hover:${shadow("inset -1px 1px #fff0cf", "inset 1px 2px #fdd889", "inset -2px 2px #fbc761", "inset 2px -2px #e5a01a")} active:bg-[linear-gradient(180deg,#cdcac3_0%,#e3e3db_8%,#e5e5de_94%,#f2f2f1_100%)] active:shadow-none`, "[#003c74]"],
  ["retroglass", "유리창", "반으로 나뉜 광택이 도는 옛 유리 버튼", "레트로 그라데이션 광택", "win7", `rounded-[3px] border border-[#8e8f8f] px-4 py-1.5 text-xs font-normal bg-[linear-gradient(#f2f2f2_45%,#ebebeb_45%,#cfcfcf)] text-[#222222] ${shadow("inset 0 0 0 1px #ffffffcc")} hover:border-[#3c7fb1] hover:bg-[linear-gradient(#eaf6fd_45%,#bee6fd_45%,#a7d9f5)] active:border-[#6d91ab] active:bg-[linear-gradient(#e5f4fc,#c4e5f6_30%_50%,#98d1ef_50%,#68b3db)] active:${shadow("inset 1px 1px 0 #00000033", "inset -1px 1px 0 #0000001a")}`, "[#3c7fb1]"],
  ["pixelblue", "파란 픽셀", "옛 게임기 화면 같은 파란 버튼", "레트로 게임 각진", "nes", pixel("#4bb0f2", "#38a5ec", "#006bb3"), "[#006bb3]"],
  ["pixelgreen", "초록 픽셀", "옛 게임기 화면 같은 초록 버튼", "레트로 게임 각진", "nes", pixel("#92cc41", "#76c442", "#4aa52e"), "[#2f7a1b]"],
  ["pixelyellow", "노란 픽셀", "옛 게임기 화면 같은 노란 버튼", "레트로 게임 각진 밝은", "nes", pixel("#f7d51d", "#f2c409", "#e59400"), "[#a86b00]"],
];

export const adapted: StyleItem[] = ROWS.map(([id, name, description, tags, source, look, focus]) => ({
  id,
  kind: "button",
  name,
  description,
  className: `cursor-pointer ${look} transition duration-150 focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-${focus} disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none`,
  tags: tags.split(" "),
  source: { origin: "adapted", url: SOURCES[source][0], license: SOURCES[source][1] },
}));
