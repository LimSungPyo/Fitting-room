/** 패키지 사이의 공용 타입. 런타임 코드를 두지 않는다. */

/** 파일 경로는 모두 세션 worktree의 projectDir 기준 상대 경로다. 줄·칸은 1부터 센다. */
export interface SourceLocation {
  file: string;
  line: number;
  column: number;
}

// ── runner ──────────────────────────────────────────
export type SessionPhase =
  | "checking"
  | "creating-worktree"
  | "building"
  | "starting"
  | "ready"
  | "stopping"
  | "stopped"
  | "failed";

export interface Session {
  id: string;
  /** 사용자가 고른 원본 폴더. 절대 쓰지 않는다 */
  originalDir: string;
  /** worktree 안에서 원본 폴더에 대응하는 폴더. 편집은 여기서만 한다 */
  projectDir: string;
  /** 앱이 띄운 화면 주소 (예: http://localhost:49231) */
  url: string;
  /** 컨테이너 안 프로젝트 경로 → projectDir 기준 상대 경로 대응 (예: "/app/src" → "src") */
  pathMappings: { container: string; project: string }[];
  /** 원본에 커밋되지 않은 변경이 있어 화면에 빠져 있으면 true */
  originalHasUncommittedChanges: boolean;
}

export type RunnerEvent =
  | { type: "phase"; phase: SessionPhase; message?: string }
  | { type: "log"; stream: "stdout" | "stderr"; line: string };

export interface Runner {
  /** signal이 중단되면 하던 일을 멈추고, 만든 것을 모두 지운 뒤 AbortError로 거절한다 */
  open(dir: string, onEvent: (event: RunnerEvent) => void, signal?: AbortSignal): Promise<Session>;
  /** 컨테이너·볼륨·네트워크·worktree를 지운다. 여러 번 불러도 안전하다 */
  close(sessionId: string): Promise<void>;
  /** 이전 비정상 종료로 남은 앱 소유 자원을 지우고 지운 것을 돌려준다 */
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
  undo(projectDir: string): Promise<EditResult | null>;
  redo(projectDir: string): Promise<EditResult | null>;
  /** 세션 시작 시점과 지금의 차이 */
  changes(projectDir: string): Promise<EditResult["files"]>;
}
