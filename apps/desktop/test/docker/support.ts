import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, readdirSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { expect } from "@playwright/test";

const SAMPLE = join(import.meta.dirname, "../../../../examples/sample-shop");
const SESSION_LABEL = "dev.fitting-room.session";
const PROJECT_LABEL = "dev.fitting-room.project";

const run = (command: string, args: string[], cwd?: string) =>
  execFileSync(command, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const docker = (...args: string[]) => run("docker", args);
const list = (...args: string[]) => docker(...args).split("\n").filter(Boolean);

export interface Repository {
  base: string;
  root: string;
  /** 앱에서 여는 폴더. 저장소의 하위 폴더다 */
  shop: string;
  /** runner가 이미지에 붙이는 프로젝트 라벨 값 */
  projectLabel: string;
}

export const git = (repository: Repository, ...args: string[]) => run("git", args, repository.root);

export function createRepository(): Repository {
  const base = realpathSync(mkdtempSync(join(tmpdir(), "fitting-room-docker-e2e-")));
  const root = join(base, "repo");
  const shop = join(root, "examples", "sample-shop");
  cpSync(SAMPLE, shop, { recursive: true, filter: (path) => !["node_modules", ".next"].includes(basename(path)) });
  const repository = { base, root, shop, projectLabel: createHash("sha256").update(shop).digest("hex").slice(0, 12) };
  git(repository, "init", "--quiet");
  git(repository, "add", "--all");
  const identity = ["-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false"];
  git(repository, ...identity, "commit", "--quiet", "--message", "처음");
  return repository;
}

export function sessionIds(dataDir: string): string[] {
  const dir = join(dataDir, "sessions");
  return existsSync(dir) ? readdirSync(dir) : [];
}

const found = (kind: "container" | "volume" | "network", filter: string) =>
  list(kind, "ls", ...(kind === "container" ? ["--all"] : []), "--quiet", "--filter", filter);

export const containersOf = (id: string) => found("container", `label=${SESSION_LABEL}=${id}`);

/** 익명 볼륨에는 라벨이 없으므로 실행 중에 이름을 적어 두어야 나중에 확인할 수 있다. */
export function volumesInUse(id: string): string[] {
  const format = '{{range .Mounts}}{{if eq .Type "volume"}}{{println .Name}}{{end}}{{end}}';
  return list("container", "inspect", "--format", format, ...containersOf(id)).map((name) => name.trim()).filter(Boolean);
}

/** 남의 Docker 자원과 섞이지 않게 이 세션의 라벨과 이름으로만 찾는다. */
export function expectSessionGone(repository: Repository, dataDir: string, id: string, volumes: string[] = []): void {
  const project = `fitting-room-${id}`;
  for (const kind of ["container", "volume", "network"] as const) {
    const filters = [`label=${SESSION_LABEL}=${id}`, `label=com.docker.compose.project=${project}`, `name=${project}`];
    expect(filters.flatMap((filter) => found(kind, filter)), `${kind}가 남았다`).toEqual([]);
  }
  const existing = new Set(list("volume", "ls", "--quiet"));
  expect(volumes.filter((name) => existing.has(name)), "쓰던 볼륨이 남았다").toEqual([]);
  expect(sessionIds(dataDir)).toEqual([]);
  expect(git(repository, "worktree", "list", "--porcelain").match(/^worktree /gm)).toHaveLength(1);
}

export const imagesOf = ({ projectLabel }: Repository) => [
  ...new Set(list("image", "ls", "--no-trunc", "--quiet", "--filter", `label=${PROJECT_LABEL}=${projectLabel}`)),
];

/** 앱은 다음에 다시 쓰려고 이미지를 남긴다. 임시 저장소의 이미지는 다시 쓸 일이 없어 시험이 지운다. */
export function removeImages(repository: Repository): void {
  for (const id of imagesOf(repository)) docker("image", "rm", "--force", id);
}

export const cacheIds = () =>
  list("buildx", "du", "--verbose").flatMap((line) => /^ID:\s*(\S+)/.exec(line)?.[1] ?? []);
