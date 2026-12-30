import { posix } from "node:path";
import type { PathMapping } from "./types";

export type SourcePath =
  | { type: "project"; file: string }
  | { type: "library" }
  /** 사용자 코드일 수 있지만 projectDir 안의 파일로 바꿀 수 없다 */
  | { type: "outside" };

const LIBRARY = /(^|\/)node_modules\/|^\[(turbopack|externals)\]|(^|\/)webpack\/(runtime|bootstrap)|^(node|native|next):/;

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function normalizeDir(dir: string): string {
  const path = posix.normalize(dir || ".").replace(/\/+$/, "");
  return path === "." ? "" : path;
}

/** 소스맵이나 개발 서버가 준 이름에서 스킴과 묶음 도구의 접두사를 뗀다 */
function stripScheme(source: string): string {
  if (source.startsWith("file://")) return decode(source.slice("file://".length));
  if (/^https?:\/\//.test(source)) {
    const path = decode(new URL(source).pathname);
    return path.startsWith("/@fs/") ? path.slice("/@fs".length) : path.replace(/^\/+/, "");
  }
  const bundled = /^(?:webpack(?:-internal)?|turbopack):\/\/[^/]*\/(.*)$/.exec(source)?.[1];
  const path = bundled === undefined ? source : bundled.replace(/\?[^/]*$/, "");
  return path.replace(/^\([\w-]+\)\//, "").replace(/^\[project\]\//, "");
}

function mapAbsolute(path: string, mappings: PathMapping[]): string | null {
  let best: { length: number; file: string } | null = null;
  for (const { container, project } of mappings) {
    const base = normalizeDir(container);
    const prefix = base === "/" ? "/" : `${base}/`;
    if (!path.startsWith(prefix) || (best && best.length >= prefix.length)) continue;
    best = { length: prefix.length, file: posix.join(normalizeDir(project) || ".", path.slice(prefix.length)) };
  }
  if (!best || best.file.startsWith("../") || best.file.startsWith("/")) return null;
  return best.file;
}

/** "/app/src → src"처럼 끝이 같으면 개발 서버가 도는 폴더가 "/app"임을 알 수 있다 */
function inferRoots(mappings: PathMapping[]): string[] {
  const roots = mappings.map(({ container, project }) => {
    const base = normalizeDir(container);
    const suffix = normalizeDir(project);
    return suffix && base.endsWith(`/${suffix}`) ? base.slice(0, -suffix.length - 1) || "/" : base;
  });
  return [...new Set(roots)];
}

/**
 * 컨테이너 안의 소스 이름을 projectDir 기준 상대 경로로 바꾼다.
 * root는 상대 경로의 기준이 되는 컨테이너 폴더다. 모르면 pathMappings에서 짐작한다.
 */
export function toProjectPath(source: string, mappings: PathMapping[], root?: string | null): SourcePath {
  if (LIBRARY.test(source)) return { type: "library" };
  const path = stripScheme(source);
  if (!path || LIBRARY.test(path)) return { type: "library" };
  const candidates = path.startsWith("/")
    ? [posix.normalize(path)]
    : (root ? [root] : inferRoots(mappings)).map((base) => posix.join(base, path));
  for (const candidate of candidates) {
    const file = mapAbsolute(candidate, mappings);
    if (file) return { type: "project", file };
  }
  return { type: "outside" };
}
