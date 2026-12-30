import { copyFile, chmod, mkdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { RunnerError } from "./errors";
import { exec, execOk } from "./exec";
import { isInside, realish } from "./paths";

export interface Repository {
  root: string;
  commonDir: string;
  /** 사용자가 연 폴더의 저장소 안 상대 경로. 최상위면 "" */
  subdir: string;
}

export const COMPOSE_FILES = ["compose.yaml", "compose.yml", "docker-compose.yml", "docker-compose.yaml"];
const OVERRIDE_FILES = COMPOSE_FILES.map((name) => name.replace(/\.(ya?ml)$/, ".override.$1"));

export const isFile = (target: string) => stat(target).then((info) => info.isFile(), () => false);
export const exists = (target: string) => stat(target).then(() => true, () => false);

export async function inspectRepository(dir: string): Promise<Repository> {
  if (!(await stat(dir).then((info) => info.isDirectory(), () => false))) {
    throw new RunnerError(`폴더를 찾을 수 없습니다: ${dir}`);
  }
  const top = await exec("git", ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"], { cwd: dir });
  if (top.code !== 0) {
    throw new RunnerError("git 저장소가 아닙니다. git으로 관리하는 프로젝트 폴더를 골라 주세요.", top.stderr.trim());
  }
  const [root, commonDir] = top.stdout.trim().split("\n") as [string, string];
  const head = await exec("git", ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"], { cwd: dir });
  if (head.code !== 0) throw new RunnerError("아직 커밋이 없는 저장소입니다. 먼저 한 번 커밋한 뒤 열어 주세요.");
  if (!(await hasComposeFile(dir))) {
    throw new RunnerError(
      "Docker Compose 파일이 없습니다. compose.yaml이나 docker-compose.yml이 있는 폴더를 골라 주세요.",
    );
  }
  const realRoot = realish(root);
  return { root: realRoot, commonDir: realish(commonDir), subdir: path.relative(realRoot, realish(dir)) };
}

async function hasComposeFile(dir: string): Promise<boolean> {
  for (const name of COMPOSE_FILES) if (await isFile(path.join(dir, name))) return true;
  return /^\s*COMPOSE_FILE\s*=/m.test(await readFile(path.join(dir, ".env"), "utf8").catch(() => ""));
}

export async function addWorktree(repository: Repository, target: string, signal: AbortSignal): Promise<void> {
  // 사용자의 post-checkout 훅이 돌지 않게 한다
  await execOk(
    "git",
    ["-c", "core.hooksPath=/dev/null", "worktree", "add", "--detach", target, "HEAD"],
    "프로젝트 사본(worktree)을 만들지 못했습니다.",
    { cwd: repository.root, signal },
  );
}

export async function removeWorktree(commonDir: string, target: string): Promise<void> {
  // git worktree prune은 사용자의 다른 worktree 기록까지 지울 수 있어 쓰지 않는다
  if (await exists(commonDir)) {
    await exec("git", [`--git-dir=${commonDir}`, "worktree", "remove", "--force", "--force", target], { cwd: commonDir });
    await rm(target, { recursive: true, force: true, maxRetries: 3 });
    const list = await execOk(
      "git",
      [`--git-dir=${commonDir}`, "worktree", "list", "--porcelain"],
      "worktree 목록을 읽지 못했습니다.",
      { cwd: commonDir },
    );
    if (list.split("\n").includes(`worktree ${target}`)) {
      throw new RunnerError("프로젝트 사본(worktree)을 지우지 못했습니다.", target);
    }
  } else {
    await rm(target, { recursive: true, force: true, maxRetries: 3 });
  }
}

/** git이 꺼내 주지 않은 파일만 원본에서 읽어 온다. 원본은 읽기만 한다 */
export async function copyPrivate(from: string, to: string): Promise<boolean> {
  if ((await exists(to)) || !(await isFile(from))) return false;
  await mkdir(path.dirname(to), { recursive: true });
  await copyFile(from, to);
  await chmod(to, 0o600);
  return true;
}

export async function copyComposeInputs(originalDir: string, projectDir: string): Promise<string[]> {
  const copied: string[] = [];
  for (const name of [".env", ...COMPOSE_FILES, ...OVERRIDE_FILES]) {
    if (await copyPrivate(path.join(originalDir, name), path.join(projectDir, name))) copied.push(path.join(projectDir, name));
  }
  return copied;
}

/** 화면에 쓰이는 폴더 안에 커밋되지 않은 변경이 있는가 */
export async function hasUncommittedChanges(repository: Repository, worktreeRoot: string, used: string[]): Promise<boolean> {
  const specs = used
    .filter((target) => isInside(worktreeRoot, target))
    .map((target) => `:(top,literal)${path.relative(worktreeRoot, target).split(path.sep).join("/")}`);
  const status = await execOk(
    "git",
    ["status", "--porcelain", "--untracked-files=normal", "--", ...specs],
    "원본의 변경 상태를 읽지 못했습니다.",
    { cwd: repository.root },
  );
  return status.trim() !== "";
}
