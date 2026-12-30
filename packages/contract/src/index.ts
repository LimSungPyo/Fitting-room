/** 패키지 사이의 공용 타입. 런타임 코드를 두지 않는다. */

/** 파일 경로는 모두 세션의 projectDir 기준 상대 경로다. 줄·칸은 1부터 센다. */
export interface SourceLocation {
  file: string;
  line: number;
  column: number;
}

// ── runner ──────────────────────────────────────────
export type SessionPhase =
  | "checking"
  | "installing"
  | "starting"
  | "ready"
  | "stopping"
  | "stopped"
  | "failed";

export interface Session {
  id: string;
  /** 프론트엔드 폴더의 절대 경로. 사용자의 원본이고, 편집도 여기에 바로 한다 */
  projectDir: string;
  /** 화면 주소 (예: http://localhost:3000/) */
  url: string;
  /** 개발 서버가 보는 절대 경로 → projectDir 기준 상대 경로. Docker로 떠 있으면 서로 다르다 */
  pathMappings: { container: string; project: string }[];
  /** 이미 떠 있던 서버에 연결했으면 true. 닫아도 끄지 않는다 */
  attached: boolean;
  /** 사용자가 알아야 할 것. 예: 포트가 바뀌었다 */
  notice: string | null;
}

export type RunnerEvent =
  | { type: "phase"; phase: SessionPhase; message?: string }
  | { type: "log"; stream: "stdout" | "stderr"; line: string }
  /** 다 열린 뒤에 개발 서버가 스스로 꺼졌다 */
  | { type: "exited"; message: string };

export interface FrontendOption {
  /** 프론트엔드 폴더의 절대 경로 */
  dir: string;
  /** 연 폴더 기준 상대 경로 */
  path: string;
  framework: string;
}

export type RunnerQuestion =
  | { type: "frontend"; options: FrontendOption[] }
  | { type: "install"; command: string; dir: string };

export interface OpenOptions {
  onEvent(event: RunnerEvent): void;
  /** frontend에는 고른 dir, install에는 "install"로 답한다. null이면 그만둔다 */
  ask(question: RunnerQuestion): Promise<string | null>;
  /** 중단되면 하던 일을 멈추고, 띄운 것을 모두 끈 뒤 AbortError로 거절한다 */
  signal?: AbortSignal;
}

export interface Runner {
  /** 폴더에서 프론트엔드를 찾아 개발 서버를 띄운다. 이미 떠 있으면 연결만 한다 */
  open(dir: string, options: OpenOptions): Promise<Session>;
  /** 앱이 띄운 개발 서버를 끈다. 여러 번 불러도 안전하다 */
  close(sessionId: string): Promise<void>;
  /** 이전 비정상 종료로 남은 개발 서버를 끄고 그 폴더를 돌려준다 */
  cleanupLeftovers(): Promise<{ removed: string[] }>;
}

// ── picker ──────────────────────────────────────────
export type ComponentKind = "button" | "link" | "input" | "badge" | "card" | "unknown";

export interface PickedElement {
  tag: string;
  text: string;
  className: string;
  rect: { x: number; y: number; width: number; height: number };
  kind: ComponentKind;
  /** 0~1. 규칙이 얼마나 확실한지 */
  confidence: number;
  /** 가장 안쪽부터 바깥쪽 순서. chain[0]은 DOM 요소를 쓴 JSX, chain[1]은 그 컴포넌트를 쓴 JSX */
  chain: { name: string; location: SourceLocation | null }[];
}

// ── catalog ─────────────────────────────────────────
export interface StyleItem {
  id: string;
  kind: ComponentKind;
  name: string;
  description: string;
  /** 모양 전부. 배치(margin, width, flex-1 등) 클래스는 넣지 않는다 */
  className: string;
  tags: string[];
  source: { origin: "original" } | { origin: "adapted"; url: string; license: string };
}

// ── editor ──────────────────────────────────────────
export type ApplyScope = "instance" | "variant" | "all";

export interface ScopeOption {
  scope: ApplyScope;
  available: boolean;
  /** 고를 수 없는 이유 (사용자에게 그대로 보여 줄 한국어 문장) */
  reason?: string;
  usageCount: number;
  usages: SourceLocation[];
}

export interface Analysis {
  componentName: string | null;
  definition: SourceLocation | null;
  usage: SourceLocation | null;
  currentVariant: string | null;
  scopes: ScopeOption[];
}

export interface EditResult {
  editId: string;
  files: { file: string; before: string; after: string }[];
}

export interface Editor {
  analyze(projectDir: string, picked: PickedElement): Promise<Analysis>;
  apply(
    projectDir: string,
    picked: PickedElement,
    styleId: string,
    scope: ApplyScope,
  ): Promise<EditResult>;
  /** 앱이 바꾼 줄만 되돌린다. 사용자가 같은 줄을 고쳤으면 아무것도 쓰지 않고 거절한다 */
  undo(projectDir: string): Promise<EditResult | null>;
  redo(projectDir: string): Promise<EditResult | null>;
  /** 앱이 바꾼 것. before는 지금 파일에서 앱의 변경만 뺀 내용이다 */
  changes(projectDir: string): Promise<EditResult["files"]>;
  /** 되돌리지 않은 수정을 오래된 것부터. 저장해 두면 나중에 revert로 되돌릴 수 있다 */
  edits(projectDir: string): Promise<EditResult[]>;
  /** 받은 수정을 모두 되돌린다. 하나라도 못 하면 아무것도 쓰지 않고 거절한다 */
  revert(projectDir: string, edits: EditResult[]): Promise<EditResult["files"]>;
  /** 수정 기록을 잊는다. 파일은 그대로 둔다 */
  forget(projectDir: string): Promise<void>;
}
