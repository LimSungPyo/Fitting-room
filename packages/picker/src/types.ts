import type { PickedElement, Session, Shape, SourceLocation, Tweaks } from "@fitting-room/contract";

export type PathMapping = Session["pathMappings"][number];

/** 대상 페이지 뷰포트 기준 CSS 픽셀 */
export interface Point {
  x: number;
  y: number;
}

export interface ElementFeatures {
  role: string | null;
  inputType: string | null;
  hasHref: boolean;
  editable: boolean;
  /** 이 요소를 최상위로 그린 컴포넌트 이름 */
  components: string[];
  childElements: number;
  filled: boolean;
  bordered: boolean;
  shadow: boolean;
  radius: number;
  paddingX: number;
  paddingY: number;
  centered: boolean;
}

/** 화면이 다시 그려져도 같은 요소를 찾는 단서 */
export interface Spot {
  /** body부터 몇 번째 자식인지 */
  path: number[];
  tag: string;
  text: string;
}

/** 고른 요소가 지금 화면에서 어떤 모양인지 */
export type Measured = Required<Pick<PickedElement, "shape" | "backdrop" | "look">> & { borderStyle: string | null };

export interface RawMeasure {
  shape: Shape;
  backdrop: string;
  borderStyle: string | null;
  height: number;
  radius: number;
  rgb: [number, number, number];
}

export interface RawPick {
  spot: Spot;
  tag: string;
  text: string;
  className: string;
  rect: PickedElement["rect"];
  hops: { name: string; stack: string }[];
  features: ElementFeatures;
  measure: RawMeasure;
}

export type PollResult =
  | { status: "waiting" | "cancelled" | "missing" }
  | { status: "picked"; picked: RawPick };

export interface RawScan {
  scanId: number;
  stacks: string[];
}

/** 화면의 형제 목록 하나. e:태그, x(컴포넌트), t(글자), c(주석), f(묶음)로 적는다 */
export interface VueLevel {
  /** 형제가 아주 많은 v-for면 null이고 item만 있다 */
  items: string[] | null;
  item?: string;
  index: number;
  key: string | number | null;
  /** 컴포넌트에 넘긴 slot의 내용이면 그 Fragment의 key */
  slot: string | null;
}

export interface ChunkLine {
  text: string;
  /** Turbopack chunk 안의 모듈 id. 모듈 구분이 없는 스크립트면 null */
  module: string | null;
  offset: number;
}

export type Evaluate = (code: string) => Promise<unknown>;

export interface PickerOptions {
  evaluate: Evaluate;
  /** 대상 화면 주소. 소스맵은 이 주소와 같은 origin에서만 받는다 */
  url: string;
  pathMappings: PathMapping[];
  /** projectDir 기준 상대 경로의 지금 내용. Vue 템플릿에서 줄 번호를 찾을 때 쓴다 */
  readSource?(file: string): Promise<string | null>;
}

export interface Picker {
  /** 페이지가 열릴 때마다 부른다. 그래야 첫 선택 전에 코드가 바뀌어도 바뀐 위치를 바로 찾는다 */
  install(): Promise<void>;
  /** 사용자가 고를 때까지 기다린다. Esc나 cancel()이면 null */
  pick(): Promise<PickedElement | null>;
  cancel(): Promise<void>;
  /** 해당 위치의 JSX가 그린 요소를 강조하고 강조한 개수를 돌려준다 */
  highlight(locations: SourceLocation[]): Promise<number>;
  clearHighlight(): Promise<void>;
  identify(point: Point): Promise<PickedElement | null>;
  /** 마지막으로 고른 요소에 코드를 고치지 않고 값을 입혀 본다. null이면 걷어 낸다. 요소가 없으면 false */
  preview(tweaks: Tweaks | null): Promise<boolean>;
  /** 마지막으로 고른 요소를 다시 잰다. 미리보기는 빼고 잰다. 요소가 없으면 null */
  measure(): Promise<Measured | null>;
}
