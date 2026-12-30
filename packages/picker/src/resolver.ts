import type { SourceLocation } from "@fitting-room/contract";
import { AnyMap, isIgnored, originalPositionFor, sourceContentFor, type TraceMap } from "@jridgewell/trace-mapping";
import { toProjectPath } from "./paths";
import { frameKey, parseStack, type Frame } from "./stack";
import type { ChunkLine, PathMapping } from "./types";

export type StackResult =
  | { type: "found"; location: SourceLocation }
  /** 라이브러리나 프레임워크가 만든 요소라 사용자 코드가 없다 */
  | { type: "library" }
  | { type: "failed" };

type FrameResult = StackResult & { startsJsx?: boolean };

interface Cached {
  etag: string | null;
  text: string;
  lines?: string[];
  map?: TraceMap;
}

interface ResolverOptions {
  url: string;
  pathMappings: PathMapping[];
  readChunkLines(requests: { url: string; line: number }[]): Promise<(ChunkLine | null)[]>;
}

const TIMEOUT_MS = 10_000;
/** 페이지 스크립트가 옛 코드의 스택이라고 판단했을 때 대신 보내는 값 */
const STALE_STACK = "stale";
const SERVER_PREFIX = "about://React/Server/";
const JSX_START = /^(<|\S*(jsxs?|jsxDEV|createElement|cloneElement)\b)/;
const FAILED: FrameResult = { type: "failed" };
const LIBRARY: FrameResult = { type: "library" };

function decodeAll(value: string): string {
  let current = value;
  for (let count = 0; count < 3; count++) {
    try {
      const next = decodeURIComponent(current);
      if (next === current) break;
      current = next;
    } catch {
      break;
    }
  }
  return current;
}

/** Next가 주는 "> 12 |  코드" 모양의 발췌에서 해당 칸부터의 코드를 읽는다. 줄이 잘려 있으면 null */
function codeAt(excerpt: string | null | undefined, column: number): string | null {
  const line = excerpt?.replace(/\u001b\[\d+m/g, "").match(/^\s*>\s*\d+ \| ?(.*)$/m)?.[1];
  return !line || line.includes("...") ? null : line.slice(column - 1);
}

/**
 * about://React/Server/ 주소를 그대로 보내면 Next가 이름을 한 번 풀어 버려, 실행 중인 chunk의 소스맵을
 * 찾지 못하고 디스크의 새 chunk로 줄을 계산한다. HMR 모듈(?id=)은 반대로 한 번 풀려야 맞는다.
 */
function serverFile(url: string): string {
  const file = url.startsWith(SERVER_PREFIX) ? url.slice(SERVER_PREFIX.length) : url;
  return file.startsWith("file://") && !file.includes("?id=") ? file.replace(/\?\d+$/, "") : url;
}

export function createResolver({ url, pathMappings, readChunkLines }: ResolverOptions) {
  const origin = new URL(url).origin;
  const cache = new Map<string, Cached>();

  /** 내용이 그대로면 이미 해석한 것을 다시 쓰고, 바뀌었으면 새로 받는다 */
  async function load(address: string): Promise<Cached> {
    if (new URL(address).origin !== origin) throw new Error("다른 origin의 파일은 받지 않습니다.");
    const known = cache.get(address);
    const response = await fetch(address, {
      headers: known?.etag ? { "if-none-match": known.etag } : {},
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status === 304 && known) return known;
    if (!response.ok) throw new Error(`파일을 받지 못했습니다 (${response.status}).`);
    const text = await response.text();
    const etag = response.headers.get("etag");
    if (known?.text === text) {
      known.etag = etag;
      return known;
    }
    const entry: Cached = { etag, text };
    cache.set(address, entry);
    return entry;
  }

  async function loadMap(address: string, chunk: Cached): Promise<TraceMap | null> {
    const reference = [...chunk.text.matchAll(/^\/\/[#@] sourceMappingURL=(\S+)\s*$/gm)].at(-1)?.[1];
    if (!reference) return null;
    let holder = chunk;
    let json: string;
    if (reference.startsWith("data:")) {
      const comma = reference.indexOf(",");
      const body = reference.slice(comma + 1);
      json = reference.slice(0, comma).endsWith(";base64")
        ? Buffer.from(body, "base64").toString("utf8")
        : decodeURIComponent(body);
    } else {
      holder = await load(new URL(reference, address).href);
      json = holder.text;
    }
    holder.map ??= new AnyMap(json, address);
    return holder.map;
  }

  const linesOf = (chunk: Cached) => (chunk.lines ??= chunk.text.split("\n"));

  function findModule(chunk: Cached, id: string): number {
    const wanted = `"${id.replaceAll(" ", "+")}",`;
    return linesOf(chunk).findIndex((line) => line.startsWith('"') && line.replaceAll(" ", "+").startsWith(wanted));
  }

  async function resolveChunkFrame(frame: Frame, loaded: ChunkLine | null): Promise<FrameResult> {
    const address = new URL(frame.url);
    if (address.origin !== origin) return FAILED;
    if (address.pathname.includes("/node_modules/")) return LIBRARY;

    const hotModule = address.pathname.includes("/_next/") ? address.search.match(/^\?id=(.+)$/)?.[1] : undefined;
    if (hotModule) address.search = "";
    const chunk = await load(address.href);
    let line = frame.line;
    if (hotModule) {
      const start = findModule(chunk, decodeAll(hotModule));
      if (start < 0) return FAILED;
      // HMR로 다시 실행한 모듈은 chunk 안의 모듈 머리 줄이 1번 줄이다
      line = start + frame.line;
    } else if (loaded) {
      // 같은 chunk의 다른 모듈이 바뀌면 줄이 밀린다. 실행된 줄을 새 chunk에서 다시 찾는다
      if (loaded.module) {
        const start = findModule(chunk, loaded.module);
        if (start < 0) return FAILED;
        line = start + 1 + loaded.offset;
      }
      if (linesOf(chunk)[line - 1] !== loaded.text) return FAILED;
    }

    const map = await loadMap(address.href, chunk);
    if (!map || line < 1) return FAILED;
    const original = originalPositionFor(map, { line, column: frame.column - 1 });
    if (original.source === null) return FAILED;
    if (isIgnored(map, original.source)) return LIBRARY;
    const path = toProjectPath(original.source, pathMappings);
    if (path.type !== "project") return path.type === "library" ? LIBRARY : FAILED;
    const code = sourceContentFor(map, original.source)?.split("\n")[original.line - 1]?.slice(original.column);
    return {
      type: "found",
      location: { file: path.file, line: original.line, column: original.column + 1 },
      ...(code === undefined ? {} : { startsJsx: JSX_START.test(code) }),
    };
  }

  async function resolveServerFrames(frames: Frame[], basePath: string): Promise<FrameResult[]> {
    if (frames.length === 0) return [];
    const response = await fetch(`${origin}${basePath}/__nextjs_original-stack-frames`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        frames: frames.map(({ name, url: file, line, column }) => ({
          methodName: name, file: serverFile(file), line1: line, column1: column, lineNumber: line, column, arguments: [],
        })),
        isServer: false,
        isEdgeServer: false,
        isAppDirectory: true,
      }),
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return frames.map(() => FAILED);
    const results = (await response.json()) as {
      value?: {
        originalStackFrame?: { file?: string | null; ignored?: boolean } & Record<string, unknown>;
        originalCodeFrame?: string | null;
      };
    }[];
    return frames.map((frame, index) => {
      const found = results[index]?.value?.originalStackFrame;
      if (!found?.file) return FAILED;
      if (found.ignored) return LIBRARY;
      const line = Number(found.line1 ?? found.lineNumber);
      const column = Number(found.column1 ?? found.column);
      if (!(line > 0) || !(column > 0)) return FAILED;
      // Next는 개발 서버가 도는 폴더 기준 상대 경로를 준다. 그 폴더는 번들 경로에서 알 수 있다
      const root = /file:\/\/(\/.*?)\/\.next\//.exec(frame.url)?.[1];
      const path = toProjectPath(found.file, pathMappings, root ? decodeAll(root) : null);
      if (path.type !== "project") return path.type === "library" ? LIBRARY : FAILED;
      const code = codeAt(results[index]?.value?.originalCodeFrame, column);
      return {
        type: "found",
        location: { file: path.file, line, column },
        ...(code === null ? {} : { startsJsx: JSX_START.test(code) }),
      };
    });
  }

  return async function resolveStacks(stacks: string[]): Promise<StackResult[]> {
    const parsed = stacks.map(parseStack);
    const results = new Map<string, FrameResult>();
    const server = new Map<string, Frame>();
    const browser = new Map<string, Frame>();
    for (const frame of parsed.flat()) {
      const key = frameKey(frame);
      if (/\/node_modules\//.test(decodeAll(frame.url)) && !/^https?:/.test(frame.url)) results.set(key, LIBRARY);
      else if (frame.url.startsWith(SERVER_PREFIX) || frame.url.startsWith("webpack-internal:")) server.set(key, frame);
      else if (/^https?:/.test(frame.url)) browser.set(key, frame);
      else results.set(key, /^(node|native):/.test(frame.url) ? LIBRARY : FAILED);
    }

    const basePath = stacks.map((stack) => stack.match(/https?:\/\/[^/\s]+(\/[^\s?]*?)?\/_next\//)).find(Boolean)?.[1] ?? "";
    const serverFrames = [...server.values()];
    const browserFrames = [...browser.values()];
    const plain = browserFrames.filter((frame) => !/\/_next\/.*\?id=/.test(frame.url));
    const loadedLines = async () => {
      const lines = plain.length > 0 ? await readChunkLines(plain.map(({ url: address, line }) => ({ url: address, line }))) : [];
      return new Map(plain.map((frame, index) => [frame, lines[index] ?? null]));
    };

    await Promise.all([
      resolveServerFrames(serverFrames, basePath)
        .catch(() => serverFrames.map(() => FAILED))
        .then((found) => found.forEach((result, index) => results.set(frameKey(serverFrames[index]!), result))),
      loadedLines().then(async (loaded) => {
        // 같은 chunk를 여러 번 받지 않도록 먼저 하나씩만 읽어 둔다
        const addresses = new Set(browserFrames.map((frame) => frame.url.replace(/(\/_next\/[^?]*)\?id=.*$/, "$1")));
        await Promise.all([...addresses].map((address) => load(address).then((chunk) => loadMap(address, chunk)).catch(() => null)));
        await Promise.all(browserFrames.map(async (frame) => {
          results.set(frameKey(frame), await resolveChunkFrame(frame, loaded.get(frame) ?? null).catch(() => FAILED));
        }));
      }),
    ]);

    return parsed.map((frames, stackIndex) => {
      if (stacks[stackIndex] === STALE_STACK) return { type: "failed" };
      for (const [index, frame] of frames.entries()) {
        const result = results.get(frameKey(frame)) ?? FAILED;
        if (result.type === "library") continue;
        if (result.type === "failed") return { type: "failed" };
        // 첫 프레임은 JSX 자리여야 한다. 아니면 옛 줄 번호이므로 틀린 위치를 주지 않는다
        if (index === 0 && result.startsJsx === false) return { type: "failed" };
        return { type: "found", location: result.location };
      }
      return { type: "library" };
    });
  };
}
