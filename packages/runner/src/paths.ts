import { realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { RunnerError } from "./errors";

const foldCase = process.platform === "darwin" || process.platform === "win32";
const normalize = (value: string) => (foldCase ? value.toLowerCase() : value);

/** target이 parent와 같거나 그 안에 있는가. macOS는 대소문자를 구분하지 않는다 */
export function isInside(parent: string, target: string): boolean {
  const relative = path.relative(normalize(parent), normalize(target));
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

/** 아직 없는 경로도 존재하는 상위 폴더까지는 심볼릭 링크를 풀어 준다 */
export function realish(target: string): string {
  let current = path.resolve(target);
  const rest: string[] = [];
  for (;;) {
    try {
      return path.join(realpathSync.native(current), ...rest);
    } catch {
      const parent = path.dirname(current);
      if (parent === current) return path.resolve(target);
      rest.unshift(path.basename(current));
      current = parent;
    }
  }
}

const SOCKETS = [
  "/var/run/docker.sock",
  "/run/docker.sock",
  "/private/var/run/docker.sock",
  path.join(os.homedir(), ".docker/run/docker.sock"),
  ...(process.env.DOCKER_HOST?.startsWith("unix://") ? [process.env.DOCKER_HOST.slice("unix://".length)] : []),
];
const SOCKET_NAME = /^(docker|containerd|podman|buildkitd).*\.sock/i;

export interface PathContext {
  /** 원본 저장소의 최상위 폴더 */
  originalRoot: string;
  /** 저장소의 .git 폴더. 원본이 linked worktree면 originalRoot 밖에 있다 */
  gitCommonDir: string;
  worktreeRoot: string;
  dataDir: string;
  /** 단위 테스트에서 파일 시스템 없이 확인하려고 주입한다 */
  realpath?: (target: string) => string;
}

/** 세션이 써도 되는 호스트 경로로 바꾼다. 바꿀 수 없으면 한국어 오류를 던진다 */
export function toSessionPath(raw: string, context: PathContext, usage: string): string {
  const { originalRoot, gitCommonDir, worktreeRoot, dataDir } = context;
  const realpath = context.realpath ?? realish;
  let target = path.resolve(raw);

  // "../shared"처럼 worktree 밖으로 나간 상대 경로는 원본 저장소를 기준으로 다시 푼다
  if (isInside(dataDir, target) && !isInside(worktreeRoot, target)) {
    target = path.resolve(originalRoot, path.relative(worktreeRoot, target));
  }
  if (isInside(worktreeRoot, target)) {
    const real = realpath(target);
    if (isInside(worktreeRoot, real)) return target;
    target = real;
  }

  const refuse = (reason: string) => new RunnerError(`${usage}이(가) ${reason} 열 수 없습니다: ${raw}`);
  const candidates = [target, realpath(target)];
  for (const candidate of candidates) {
    if (SOCKET_NAME.test(path.basename(candidate)) || SOCKETS.some((socket) => isInside(candidate, socket))) {
      throw refuse("Docker 소켓에 접근하게 되어");
    }
  }
  for (const candidate of candidates) {
    if (isInside(gitCommonDir, candidate) || isInside(path.join(originalRoot, ".git"), candidate)) {
      throw refuse("원본 저장소의 git 기록을 가리켜");
    }
    if (isInside(originalRoot, candidate) && normalize(originalRoot) !== normalize(candidate)) {
      const moved = path.join(worktreeRoot, candidate.slice(originalRoot.length));
      if (!isInside(worktreeRoot, realpath(moved))) throw refuse("원본 저장소를 가리켜");
      return moved;
    }
    if (normalize(originalRoot) === normalize(candidate)) return worktreeRoot;
  }
  const mainRoot = path.basename(gitCommonDir) === ".git" ? path.dirname(gitCommonDir) : gitCommonDir;
  for (const candidate of candidates) {
    if (isInside(candidate, originalRoot) || isInside(candidate, gitCommonDir) || isInside(mainRoot, candidate)) {
      throw refuse("원본 저장소를 가리켜");
    }
  }
  return target;
}
