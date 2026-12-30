import type { StyleItem } from "@fitting-room/contract";

/** 색 이름과 진하기로 적는 마감. 밝기 차이는 시험이 상태마다 4.5:1을 넘는지 확인한다 */
const solid = (c: string) => `bg-${c}-700 text-white hover:bg-${c}-800 active:bg-${c}-900`;
const deep = (c: string) => `bg-${c}-900 text-${c}-50 hover:bg-${c}-800 active:bg-${c}-950`;
const bright = (c: string) => `bg-${c}-300 text-${c}-950 hover:bg-${c}-400 active:bg-${c}-500`;
const pastel = (c: string) => `bg-${c}-100 text-${c}-900 hover:bg-${c}-200 active:bg-${c}-300`;
const line = (c: string) => `border-${c}-700 bg-transparent text-${c}-800 hover:bg-${c}-50 active:bg-${c}-100`;
const flip = (c: string) => `border-${c}-700 bg-transparent text-${c}-700 hover:bg-${c}-700 hover:text-white active:bg-${c}-900 active:text-white`;
const ghost = (c: string) => `bg-transparent text-${c}-800 hover:bg-${c}-100 active:bg-${c}-200`;
const blend = (to: string, a: string, b: string) =>
  `bg-linear-to-${to} from-${a}-700 to-${b}-700 text-white hover:from-${a}-800 hover:to-${b}-800 active:from-${a}-900 active:to-${b}-900`;
const mist = (to: string, a: string, b: string) =>
  `bg-linear-to-${to} from-${a}-100 to-${b}-200 text-${b}-950 hover:from-${a}-200 hover:to-${b}-300 active:from-${a}-300 active:to-${b}-300`;
const press = (c: string, depth: string, size = 5) =>
  `bg-${c}-700 text-white shadow-[0_${size}px_0_${depth}] hover:bg-${c}-800 active:translate-y-1 active:shadow-[0_1px_0_${depth}] motion-reduce:active:translate-none`;
const block = (c: string, size = 4) =>
  `border-black bg-${c}-300 text-black shadow-[${size}px_${size}px_0_#000] hover:translate-0.5 hover:shadow-[${size - 2}px_${size - 2}px_0_#000] active:translate-1 active:shadow-none motion-reduce:hover:translate-none motion-reduce:active:translate-none`;
const glow = (c: string, light: string) =>
  `border-${c}-400 bg-${c}-950 text-${c}-200 shadow-[0_0_14px_${light}80] hover:bg-${c}-900 hover:shadow-[0_0_26px_${light}] active:bg-${c}-800`;
const halo = (c: string, light: string) =>
  `bg-${c}-700 text-white shadow-[0_8px_20px_-6px_${light}] hover:bg-${c}-800 hover:shadow-[0_12px_28px_-6px_${light}] active:bg-${c}-900 active:shadow-none`;
const paper = (c: string) =>
  `border-${c}-200 bg-white text-${c}-900 hover:bg-${c}-50 active:bg-${c}-100`;
const dug = (c: string) =>
  `bg-${c}-200 text-${c}-900 inset-shadow-sm hover:bg-${c}-300 active:bg-${c}-300 active:shadow-[inset_0_3px_6px_#00000040]`;
const LIFT = "hover:-translate-y-0.5 hover:shadow-lg active:translate-y-0 active:shadow-xs motion-reduce:hover:translate-none";
const SHRINK = "active:scale-95 motion-reduce:active:scale-none";
const GROW = "hover:scale-105 active:scale-100 motion-reduce:hover:scale-none";

const SIZE = {
  xs: "px-3 py-1 text-xs",
  sm: "px-4 py-1.5 text-sm",
  md: "px-5 py-2.5 text-sm",
  lg: "px-7 py-3 text-base",
  xl: "px-9 py-4 text-lg",
  wide: "px-12 py-3 text-sm",
  slim: "px-6 py-1.5 text-sm",
  tall: "px-5 py-4 text-sm",
};

type Row = [id: string, name: string, description: string, tags: string, size: keyof typeof SIZE, look: string, focus: string];

const ROWS: Row[] = [
  // 채운 버튼
  ["cobalt", "코발트", "어디에나 어울리는 또렷한 파란 버튼", "기본 업무용 단정한", "md", `rounded-md font-medium ${solid("blue")}`, "blue-700"],
  ["indigo", "남보라", "차분한 남보라에 얇은 글자를 얹은 버튼", "기본 차분한 업무용", "md", `rounded-lg font-normal ${solid("indigo")}`, "indigo-700"],
  ["brick", "벽돌", "모서리를 살짝만 깎은 붉은 벽돌 버튼", "각진 따뜻한 강조", "md", `rounded-xs font-semibold ${solid("red")}`, "red-700"],
  ["forest", "숲", "깊은 초록을 네모반듯하게 채운 버튼", "각진 자연 묵직한", "lg", `rounded-none font-medium ${deep("green")}`, "green-800"],
  ["grape", "포도알", "보랏빛을 동글게 담은 버튼", "둥근 귀여운", "md", `rounded-2xl font-semibold ${solid("purple")}`, "purple-700"],
  ["teal", "청록", "맑은 청록 면에 넉넉한 여백을 둔 버튼", "시원한 단정한", "wide", `rounded-md font-medium ${solid("teal")}`, "teal-700"],
  ["midnight", "자정", "거의 검은 남색의 묵직한 버튼", "어두운 고급스러운 차분한", "lg", `rounded-lg font-medium ${deep("slate")}`, "slate-900"],
  ["espresso", "에스프레소", "진한 갈색 면에 자간을 벌린 버튼", "어두운 고급스러운 따뜻한", "lg", `rounded-none font-normal tracking-widest ${deep("amber")}`, "amber-900"],
  ["ink", "먹", "새까만 면에 흰 글자만 둔 버튼", "어두운 미니멀 고급스러운", "md", "rounded-none font-medium bg-black text-white hover:bg-neutral-800 active:bg-neutral-700", "neutral-900"],
  ["carbon", "카본", "둥근 숯색 알약 버튼", "어두운 알약형 미니멀", "md", `rounded-full font-medium ${deep("zinc")}`, "zinc-900"],
  ["cherry", "체리", "톡 튀는 진분홍 알약 버튼", "알약형 귀여운 강조", "lg", `rounded-full font-bold ${solid("pink")}`, "pink-700"],
  ["ocean", "바다", "짙은 바다색의 큼직한 버튼", "큰 시원한 강조", "xl", `rounded-xl font-semibold ${solid("cyan")}`, "cyan-700"],
  ["wine", "와인", "검붉은 색에 가는 글자를 얹은 버튼", "고급스러운 어두운 차분한", "wide", `rounded-sm font-light tracking-wide ${deep("rose")}`, "rose-900"],
  ["olive", "올리브", "풀빛이 도는 짙은 색의 작은 버튼", "작은 자연 차분한", "sm", `rounded-md font-medium ${deep("lime")}`, "lime-900"],
  ["royal", "로열", "굵은 글자를 꽉 채운 보라 버튼", "강한 강조 큰", "xl", `rounded-md font-black ${solid("violet")}`, "violet-700"],
  ["tab", "이름표", "작고 네모난 회색 버튼", "작은 업무용 미니멀", "xs", `rounded-sm font-medium ${deep("gray")}`, "gray-800"],

  // 밝은 버튼
  ["lemon", "레몬", "환한 노란 면에 진한 글자를 둔 버튼", "밝은 산뜻한 강조", "md", `rounded-lg font-semibold ${bright("yellow")}`, "yellow-700"],
  ["mint", "민트", "시원한 민트색 알약 버튼", "밝은 알약형 산뜻한", "md", `rounded-full font-medium ${bright("emerald")}`, "emerald-700"],
  ["sky", "하늘", "맑은 하늘색의 둥근 버튼", "밝은 시원한 둥근", "lg", `rounded-xl font-medium ${bright("sky")}`, "sky-700"],
  ["peach", "복숭아", "말랑한 주황빛의 크게 둥근 버튼", "밝은 둥근 따뜻한 귀여운", "lg", `rounded-3xl font-semibold ${bright("orange")}`, "orange-700"],
  ["limeade", "라임에이드", "형광빛 라임을 각지게 채운 버튼", "밝은 각진 강한", "md", `rounded-none font-bold ${bright("lime")}`, "lime-700"],
  ["blossom", "벚꽃", "연분홍 면에 진한 글자를 둔 부드러운 버튼", "파스텔 부드러운 귀여운", "md", `rounded-2xl font-medium ${pastel("pink")}`, "pink-700"],
  ["lavender", "라벤더", "연보라 면을 옅게 깐 버튼", "파스텔 차분한 부드러운", "md", `rounded-lg font-medium ${pastel("violet")}`, "violet-700"],
  ["cloud", "구름", "옅은 파랑을 알약에 담은 버튼", "파스텔 알약형 부드러운", "slim", `rounded-full font-normal ${pastel("sky")}`, "sky-700"],
  ["sage", "세이지", "옅은 풀빛의 편안한 버튼", "파스텔 자연 차분한", "md", `rounded-md font-normal ${pastel("green")}`, "green-700"],
  ["butter", "버터", "크림빛 면에 갈색 글자를 둔 버튼", "파스텔 따뜻한 부드러운", "lg", `rounded-xl font-medium ${pastel("amber")}`, "amber-700"],
  ["coral", "산호", "옅은 산호색의 작은 알약 버튼", "파스텔 작은 알약형", "xs", `rounded-full font-semibold ${pastel("rose")}`, "rose-700"],
  ["aqua", "물빛", "물빛을 네모나게 깐 버튼", "파스텔 각진 시원한", "md", `rounded-none font-medium ${pastel("cyan")}`, "cyan-700"],
  ["linen", "린넨", "베이지 면에 넓은 자간을 둔 버튼", "차분한 고급스러운 자연", "wide", `rounded-none border border-stone-300 font-normal tracking-widest ${pastel("stone")}`, "stone-700"],
  ["chip", "칩", "필터 단추처럼 작고 둥근 회색 버튼", "작은 알약형 업무용", "xs", `rounded-full border border-slate-300 font-medium ${pastel("slate")}`, "slate-700"],

  // 외곽선
  ["wireblue", "파란 선", "가는 파란 테두리만 두른 버튼", "외곽선 업무용 단정한", "md", `rounded-md border font-medium ${line("blue")}`, "blue-700"],
  ["wiregreen", "초록 선", "초록 테두리를 알약으로 두른 버튼", "외곽선 알약형 산뜻한", "md", `rounded-full border font-medium ${line("emerald")}`, "emerald-700"],
  ["wirebold", "굵은 선", "굵은 검은 테두리의 각진 버튼", "외곽선 각진 강한", "lg", `rounded-none border-3 font-bold ${flip("neutral")}`, "neutral-900"],
  ["fliprose", "뒤집는 장미", "올리면 장밋빛으로 가득 차는 버튼", "외곽선 둥근 강조", "md", `rounded-xl border-2 font-semibold ${flip("rose")}`, "rose-700"],
  ["flipviolet", "뒤집는 보라", "올리면 보라로 차오르는 알약 버튼", "외곽선 알약형 강조", "lg", `rounded-full border-2 font-semibold ${flip("violet")}`, "violet-700"],
  ["flipteal", "뒤집는 청록", "올리면 청록으로 바뀌는 네모 버튼", "외곽선 각진 시원한", "md", `rounded-none border font-medium tracking-wide ${flip("teal")}`, "teal-700"],
  ["dashed", "점선", "점선으로 가볍게 두른 버튼", "외곽선 점선 가벼운", "md", `rounded-md border-2 border-dashed font-medium ${line("slate")}`, "slate-700"],
  ["coupon", "쿠폰", "굵은 점선을 두른 따뜻한 쿠폰 버튼", "점선 따뜻한 귀여운", "lg", `rounded-xl border-2 border-dashed font-bold ${paper("orange").replace("border-orange-200", "border-orange-600")}`, "orange-700"],
  ["dotted", "점점이", "동그란 점으로 두른 귀여운 버튼", "점선 귀여운 둥근", "md", `rounded-2xl border-3 border-dotted font-semibold ${line("pink")}`, "pink-700"],
  ["double", "겹선", "두 줄 테두리의 고전적인 버튼", "외곽선 고전적인 고급스러운", "wide", `rounded-none border-4 border-double font-serif font-normal ${flip("stone")}`, "stone-800"],
  ["sidebar", "옆줄", "왼쪽에만 굵은 줄이 있는 버튼", "각진 업무용 포인트", "md", `rounded-none border-l-4 border-blue-700 font-medium bg-blue-50 text-blue-900 hover:bg-blue-100 active:bg-blue-200`, "blue-700"],
  ["baseline", "바닥줄", "아래에만 줄을 둔 탭 같은 버튼", "미니멀 밑줄 업무용", "md", `rounded-none border-b-2 font-medium ${line("indigo")}`, "indigo-700"],
  ["paperwhite", "흰 종이", "하얀 면에 옅은 테두리를 두른 버튼", "미니멀 업무용 밝은", "md", `rounded-md border font-medium shadow-xs ${paper("gray")}`, "gray-700"],
  ["papersoft", "둥근 종이", "하얀 면을 크게 둥글린 버튼", "둥근 밝은 부드러운", "lg", `rounded-3xl border font-medium shadow-sm ${paper("zinc")}`, "zinc-700"],
  ["framed", "액자", "테두리와 바깥 고리를 함께 두른 버튼", "고급스러운 외곽선 강조", "md", "rounded-md font-medium bg-slate-900 text-white ring-2 ring-slate-900 ring-offset-2 hover:bg-slate-800 active:bg-slate-700", "slate-500"],
  ["orbit", "궤도", "분홍 고리가 바깥을 도는 알약 버튼", "알약형 귀여운 강조", "md", "rounded-full font-semibold bg-fuchsia-700 text-white ring-2 ring-fuchsia-300 ring-offset-2 hover:bg-fuchsia-800 active:bg-fuchsia-900", "fuchsia-900"],

  // 글자만
  ["whisper", "속삭임", "평소에는 글자만 보이는 버튼", "텍스트 미니멀 가벼운", "sm", `rounded-md font-medium ${ghost("slate")}`, "slate-700"],
  ["whisperblue", "파란 속삭임", "파란 글자만 있다가 올리면 옅게 깔리는 버튼", "텍스트 업무용 가벼운", "sm", `rounded-full font-semibold ${ghost("blue")}`, "blue-700"],
  ["whisperred", "붉은 속삭임", "붉은 글자만 있는 네모 버튼", "텍스트 가벼운 각진", "md", `rounded-none font-medium ${ghost("red")}`, "red-700"],
  ["caption", "캡션", "자간을 벌린 대문자 글자 버튼", "텍스트 고급스러운 작은", "xs", `rounded-none font-semibold tracking-widest uppercase ${ghost("neutral")}`, "neutral-700"],
  ["wavy", "물결", "글자 아래 물결이 흐르는 버튼", "밑줄 귀여운 텍스트", "sm", "rounded-sm bg-transparent font-medium text-teal-800 underline decoration-teal-500 decoration-wavy underline-offset-6 hover:text-teal-950 hover:decoration-2 active:text-teal-700", "teal-700"],
  ["dottedline", "점 밑줄", "점선 밑줄을 그은 조용한 버튼", "밑줄 텍스트 차분한", "sm", "rounded-sm bg-transparent font-normal text-stone-700 underline decoration-dotted decoration-2 underline-offset-4 hover:text-stone-950 hover:decoration-solid active:text-stone-600", "stone-700"],

  // 그라데이션
  ["aurora", "오로라", "청록에서 보라로 흐르는 버튼", "그라데이션 시원한 화려한", "lg", `rounded-xl font-semibold ${blend("r", "teal", "violet")}`, "violet-700"],
  ["dusk", "해질녘", "남색에서 분홍으로 저무는 알약 버튼", "그라데이션 알약형 화려한", "lg", `rounded-full font-semibold ${blend("r", "indigo", "pink")}`, "indigo-700"],
  ["deepsea", "심해", "파랑이 아래로 깊어지는 버튼", "그라데이션 시원한 묵직한", "md", `rounded-md font-medium ${blend("b", "sky", "blue")}`, "blue-700"],
  ["ember", "불씨", "붉은빛이 비스듬히 타오르는 버튼", "그라데이션 따뜻한 강한", "lg", `rounded-none font-bold ${blend("br", "red", "orange")}`, "red-700"],
  ["berry", "베리", "보라와 분홍을 섞은 둥근 버튼", "그라데이션 둥근 귀여운", "md", `rounded-3xl font-semibold ${blend("tr", "purple", "rose")}`, "purple-700"],
  ["meadow", "초원", "연두에서 초록으로 번지는 버튼", "그라데이션 자연 산뜻한", "md", `rounded-lg font-medium ${blend("r", "green", "teal")}`, "green-700"],
  ["steel", "강철", "금속처럼 위아래로 빛이 다른 버튼", "그라데이션 어두운 묵직한", "md", `rounded-sm border border-slate-900 font-semibold inset-shadow-2xs inset-shadow-white/30 ${blend("b", "slate", "gray")}`, "slate-700"],
  ["dawn", "새벽", "옅은 분홍에서 보라로 번지는 버튼", "그라데이션 파스텔 부드러운", "lg", `rounded-2xl font-medium ${mist("r", "rose", "violet")}`, "violet-700"],
  ["sorbet", "소르베", "노랑과 분홍이 섞인 달콤한 버튼", "그라데이션 파스텔 귀여운", "md", `rounded-full font-semibold ${mist("br", "yellow", "pink")}`, "pink-700"],
  ["glacier", "빙하", "얼음처럼 옅은 푸른 버튼", "그라데이션 파스텔 시원한", "lg", `rounded-lg border border-sky-300 font-medium ${mist("b", "cyan", "sky")}`, "sky-700"],
  ["pearl", "진주", "은은하게 빛나는 회백색 버튼", "그라데이션 고급스러운 밝은", "wide", `rounded-full border border-stone-300 font-normal shadow-sm ${mist("b", "stone", "stone")}`, "stone-700"],

  // 입체
  ["keyred", "빨간 건반", "두툼한 빨간 버튼. 누르면 쑥 들어간다", "3D 눌림 강한", "lg", `rounded-lg font-bold ${press("red", "#7f1d1d", 6)}`, "red-700"],
  ["keygreen", "초록 건반", "두툼한 초록 알약 버튼", "3D 눌림 알약형", "lg", `rounded-full font-bold ${press("green", "#14532d")}`, "green-700"],
  ["keyviolet", "보라 건반", "각지고 두툼한 보라 버튼", "3D 눌림 각진", "md", `rounded-none font-semibold ${press("violet", "#4c1d95")}`, "violet-700"],
  ["keyslate", "돌 건반", "얇은 두께의 짙은 회색 버튼", "3D 눌림 어두운", "sm", `rounded-md font-medium ${press("slate", "#0f172a", 3)}`, "slate-700"],
  ["arcade", "오락실", "큼직하고 동그란 오락실 버튼", "3D 눌림 큰 귀여운", "xl", `rounded-full font-black ${press("rose", "#881337", 8)}`, "rose-700"],
  ["tile", "타일", "밝은 면이 살짝 솟은 네모 타일 버튼", "3D 밝은 업무용", "md", "rounded-md border border-gray-300 font-medium bg-gray-50 text-gray-900 shadow-[0_3px_0_#d1d5db] hover:bg-gray-100 active:translate-y-0.5 active:shadow-[0_1px_0_#d1d5db] motion-reduce:active:translate-none", "gray-700"],
  ["pebble", "조약돌", "아래로 그림자가 넓게 퍼지는 둥근 버튼", "그림자 둥근 부드러운", "lg", `rounded-3xl font-medium shadow-md ${LIFT} bg-white text-stone-800 hover:bg-stone-50 active:bg-stone-100`, "stone-700"],
  ["floating", "떠오름", "올리면 살짝 떠오르는 파란 버튼", "그림자 움직임 단정한", "md", `rounded-lg font-semibold shadow-sm ${LIFT} ${solid("blue")}`, "blue-700"],
  ["balloon", "풍선", "올리면 조금 커지는 분홍 버튼", "움직임 귀여운 둥근", "lg", `rounded-3xl font-bold ${GROW} ${solid("fuchsia")}`, "fuchsia-700"],
  ["pop", "콩콩", "누르면 쏙 줄어드는 노란 버튼", "움직임 귀여운 밝은", "md", `rounded-2xl font-bold ${SHRINK} ${bright("amber")}`, "amber-700"],
  ["halorose", "장미 후광", "아래로 장밋빛 그림자가 번지는 버튼", "그림자 화려한 따뜻한", "lg", `rounded-xl font-semibold ${halo("rose", "#e11d48")}`, "rose-700"],
  ["haloblue", "파란 후광", "아래로 파란 그림자가 번지는 알약 버튼", "그림자 알약형 시원한", "lg", `rounded-full font-semibold ${halo("blue", "#2563eb")}`, "blue-700"],
  ["halogreen", "초록 후광", "초록 그림자가 은은한 버튼", "그림자 산뜻한 자연", "md", `rounded-md font-medium ${halo("emerald", "#059669")}`, "emerald-700"],
  ["dug", "음각", "바탕을 파낸 듯 안쪽에 그늘이 진 버튼", "그림자 뉴모피즘 차분한", "md", `rounded-lg font-medium ${dug("slate")}`, "slate-700"],
  ["dugsand", "모래 음각", "모래를 눌러 놓은 듯한 알약 버튼", "뉴모피즘 알약형 자연", "md", `rounded-full font-medium ${dug("amber")}`, "amber-700"],

  // 브루탈
  ["blockpink", "분홍 블록", "굵은 테두리와 딱딱한 그림자의 분홍 버튼", "브루탈리즘 강한 귀여운", "md", `rounded-none border-2 font-bold ${block("pink")}`, "blue-700"],
  ["blockcyan", "하늘 블록", "모서리를 둥글린 하늘색 블록 버튼", "브루탈리즘 둥근 시원한", "md", `rounded-xl border-2 font-bold ${block("cyan")}`, "blue-700"],
  ["blocklime", "라임 블록", "커다란 라임색 블록 버튼", "브루탈리즘 큰 강한", "xl", `rounded-none border-4 font-black uppercase ${block("lime", 6)}`, "blue-700"],
  ["blockpill", "알약 블록", "딱딱한 그림자를 단 주황 알약 버튼", "브루탈리즘 알약형 따뜻한", "lg", `rounded-full border-2 font-bold ${block("orange")}`, "blue-700"],
  ["blockviolet", "보라 블록", "작고 단단한 보라 블록 버튼", "브루탈리즘 작은 강한", "sm", `rounded-md border-2 font-semibold ${block("violet", 3)}`, "blue-700"],

  // 네온과 유리
  ["neoncyan", "시안 네온", "어두운 바탕에 시안빛이 번지는 버튼", "네온 어두운 시원한", "md", `rounded-md border font-semibold ${glow("cyan", "#22d3ee")}`, "cyan-600"],
  ["neonpink", "핑크 네온", "어두운 알약에 분홍빛이 번지는 버튼", "네온 어두운 알약형", "lg", `rounded-full border-2 font-bold ${glow("fuchsia", "#e879f9")}`, "fuchsia-600"],
  ["neonamber", "호박 네온", "호박색 불빛이 도는 각진 버튼", "네온 어두운 따뜻한", "md", `rounded-none border font-mono font-medium ${glow("amber", "#fbbf24")}`, "amber-600"],
  ["terminal", "터미널", "검은 화면에 초록 글자를 띄운 버튼", "어두운 고정폭 개발자", "sm", "rounded-sm border border-green-700 font-mono font-medium bg-black text-green-400 hover:bg-green-950 active:bg-green-900", "green-600"],
  ["smoke", "연기 유리", "짙은 연기가 비치는 유리 버튼", "글래스 어두운 고급스러운", "md", "rounded-xl border border-white/20 font-medium bg-black/75 text-white backdrop-blur-sm hover:bg-black/85 active:bg-black/95", "zinc-600"],
  ["milk", "우유 유리", "뿌연 흰 유리 버튼", "글래스 밝은 부드러운", "lg", "rounded-2xl border border-white/60 font-medium bg-white/80 text-slate-950 shadow-md backdrop-blur-lg hover:bg-white/90 active:bg-white/95", "slate-700"],

  // 글꼴과 분위기
  ["novel", "소설", "명조 글자를 크게 둔 고전적인 버튼", "고전적인 고급스러운 큰", "xl", `rounded-none font-serif font-normal ${deep("stone")}`, "stone-900"],
  ["letter", "편지", "크림색 종이에 명조 글자를 쓴 버튼", "고전적인 따뜻한 부드러운", "lg", `rounded-sm border border-amber-300 font-serif font-medium ${pastel("orange")}`, "orange-700"],
  ["typewriter", "타자기", "고정폭 글자를 각진 테두리에 담은 버튼", "고정폭 고전적인 외곽선", "md", `rounded-none border font-mono font-normal ${paper("neutral").replace("border-neutral-200", "border-neutral-700")}`, "neutral-700"],
  ["runway", "런웨이", "가늘고 넓게 펼친 대문자 버튼", "고급스러운 미니멀 각진", "wide", `rounded-none border font-light tracking-widest uppercase ${flip("zinc")}`, "zinc-900"],
  ["poster", "포스터", "아주 굵은 글자를 꽉 채운 버튼", "강한 큰 각진", "xl", `rounded-none font-black tracking-tight uppercase ${solid("orange")}`, "orange-700"],
  ["tallblock", "세로 블록", "위아래 여백이 넉넉한 버튼", "묵직한 업무용 각진", "tall", `rounded-sm font-semibold ${deep("blue")}`, "blue-900"],
  ["ribbon", "리본", "낮고 길게 뻗은 청록 버튼", "작은 시원한 단정한", "slim", `rounded-xs font-semibold tracking-wide ${deep("teal")}`, "teal-800"],
];

export const collection: StyleItem[] = ROWS.map(([id, name, description, tags, size, look, focus]) => ({
  id,
  kind: "button",
  name,
  description,
  // 끈 상태에서는 hover·active도 막아야 색이 바뀌지 않는다
  className: `cursor-pointer ${SIZE[size]} ${look} transition duration-150 focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-${focus} disabled:pointer-events-none disabled:opacity-50 motion-reduce:transition-none`,
  tags: tags.split(" "),
  source: { origin: "original" },
}));
