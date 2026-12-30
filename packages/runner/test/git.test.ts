import { chmodSync, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { addWorktree, copyComposeInputs, hasUncommittedChanges, inspectRepository, removeWorktree } from "../src/git";
import { activeSessions, createRecord, isAlive, listRecords, processStartedAt } from "../src/records";
import { createRunner } from "../src/runner";
import { createRepository, git, temporaryDir, write } from "./helpers";

const created: string[] = [];
const track = (dir: string) => (created.push(dir), dir);
afterAll(() => created.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

describe("저장소 확인", () => {
  it("이해하기 쉬운 한국어 오류를 낸다", async () => {
    const plain = track(temporaryDir("plain"));
    await expect(inspectRepository(path.join(plain, "none"))).rejects.toThrow("폴더를 찾을 수 없습니다");
    await expect(inspectRepository(plain)).rejects.toThrow("git 저장소가 아닙니다");
    git(plain, "init", "--quiet");
    await expect(inspectRepository(plain)).rejects.toThrow("아직 커밋이 없는");
    await expect(inspectRepository(track(createRepository("nocompose", { a: "" })))).rejects.toThrow("Compose 파일이 없습니다");
  });

  it("실패한 open은 failed로 끝나고 세션을 남기지 않는다", async () => {
    const dataDir = track(temporaryDir("data"));
    const phases: string[] = [];
    const opening = createRunner({ dataDir }).open(track(temporaryDir("plain")), (event) => {
      if (event.type === "phase") phases.push(event.phase);
    });
    await expect(opening).rejects.toThrow("git 저장소가 아닙니다");
    expect(phases).toEqual(["checking", "failed"]);
    expect(await listRecords(dataDir)).toEqual([]);
  });
});

it("이미 취소된 신호로 열면 아무것도 만들지 않고 AbortError로 거절한다", async () => {
  const dataDir = track(temporaryDir("data"));
  const root = track(createRepository("aborted", { "compose.yaml": "services: {}\n" }));
  const events: unknown[] = [];
  const opening = createRunner({ dataDir }).open(root, (event) => events.push(event), AbortSignal.abort());
  await expect(opening).rejects.toMatchObject({ name: "AbortError" });
  expect(events).toEqual([]);
  expect(readdirSync(dataDir)).toEqual([]);
  expect(git(root, "worktree", "list").split("\n")).toHaveLength(1);
});

it("하위 폴더를 열고, 훅 없이 꺼내고, 원본을 바꾸지 않고, 흔적 없이 지운다", async () => {
  const root = track(createRepository("repo", { ".gitignore": ".env\n", "shop/compose.yaml": "services: {}\n", "other/a.txt": "1" }));
  write(root, { "shop/.env": "TOKEN=abcd\n", ".git/hooks/post-checkout": `#!/bin/sh\ntouch ${root}/hooked\n` });
  chmodSync(path.join(root, ".git/hooks/post-checkout"), 0o755);
  git(root, "config", "core.hooksPath", path.join(root, ".git/hooks"));
  const repository = await inspectRepository(path.join(root, "shop"));
  expect(repository).toMatchObject({ root, subdir: "shop" });

  const worktree = path.join(track(temporaryDir("tree")), "worktree");
  const before = git(root, "worktree", "list");
  await addWorktree(repository, worktree, new AbortController().signal);
  const projectDir = path.join(worktree, "shop");
  expect(await copyComposeInputs(path.join(root, "shop"), projectDir)).toEqual([path.join(projectDir, ".env")]);
  expect(statSync(path.join(projectDir, ".env")).mode & 0o777).toBe(0o600);
  expect(existsSync(path.join(root, "hooked"))).toBe(false);

  expect(await hasUncommittedChanges(repository, worktree, [projectDir])).toBe(false);
  writeFileSync(path.join(root, "other/a.txt"), "2");
  expect(await hasUncommittedChanges(repository, worktree, [projectDir])).toBe(false);
  expect(await hasUncommittedChanges(repository, worktree, [worktree])).toBe(true);
  write(root, { "shop/new.tsx": "" });
  expect(await hasUncommittedChanges(repository, worktree, [projectDir])).toBe(true);

  await removeWorktree(repository.commonDir, worktree);
  expect(existsSync(worktree)).toBe(false);
  expect(git(root, "worktree", "list")).toBe(before);
  expect(readFileSync(path.join(root, "shop/.env"), "utf8")).toBe("TOKEN=abcd\n");
});

it("살아 있는 프로세스의 세션만 살아 있다고 본다", async () => {
  const dataDir = track(temporaryDir("data"));
  const parent = { pid: process.ppid, startedAt: (await processStartedAt(process.ppid))! };
  const record = (id: string, owner: { pid: number; startedAt: string }) => ({
    id, projectName: `fitting-room-${id}`, originalDir: "/x", gitCommonDir: "/x/.git", owner,
  });
  const own = { pid: process.pid, startedAt: (await processStartedAt(process.pid))! };
  await createRecord(dataDir, record("aaaaaaaaaaaa", parent));
  await createRecord(dataDir, record("bbbbbbbbbbbb", { ...parent, startedAt: "Thu Jan  1 00:00:00 1970" }));
  await createRecord(dataDir, record("cccccccccccc", own));
  await createRecord(dataDir, record("dddddddddddd", own));
  activeSessions.add("dddddddddddd");
  write(dataDir, { "sessions/eeeeeeeeeeee/session.json": "{", "sessions/남의폴더/session.json": "{}" });
  const alive = Object.fromEntries(await Promise.all((await listRecords(dataDir)).map(async (item) => [item.id[0], await isAlive(item)])));
  activeSessions.delete("dddddddddddd");
  expect(alive).toEqual({ a: true, b: false, c: false, d: true });
});
