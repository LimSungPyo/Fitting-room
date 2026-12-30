import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { exec } from "./exec";

export interface SessionRecord {
  id: string;
  projectName: string;
  originalDir: string;
  gitCommonDir: string;
  /** 세션을 연 앱 프로세스. pid는 재사용되므로 시작 시각까지 함께 비교한다 */
  owner: { pid: number; startedAt: string };
}

/** 이 프로세스가 지금 쥐고 있는 세션. 같은 프로세스 안의 다른 Runner끼리도 서로의 세션을 지우지 않게 한다 */
export const activeSessions = new Set<string>();

const RECORD = "session.json";
export const SESSION_ID = /^[0-9a-f]{12}$/;

export const sessionsDir = (dataDir: string) => path.join(dataDir, "sessions");
export const sessionDir = (dataDir: string, id: string) => path.join(sessionsDir(dataDir), id);

/** 살아 있는 프로세스의 시작 시각. 없으면 null */
export async function processStartedAt(pid: number): Promise<string | null> {
  try {
    process.kill(pid, 0);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EPERM") return null;
  }
  if (process.platform === "win32") return "unknown";
  const result = await exec("ps", ["-o", "lstart=", "-p", String(pid)]);
  return result.stdout.trim() || null;
}

/** 자원을 만들기 전에 기록부터 남긴다. 기록이 없는 세션 폴더가 보이지 않도록 이름을 나중에 바꾼다 */
export async function createRecord(dataDir: string, record: SessionRecord): Promise<void> {
  const target = sessionDir(dataDir, record.id);
  const temporary = `${target}.tmp`;
  await mkdir(temporary, { recursive: true, mode: 0o700 });
  await writeFile(path.join(temporary, RECORD), JSON.stringify(record, null, 2), { mode: 0o600 });
  await rename(temporary, target);
}

export async function readRecord(dataDir: string, id: string): Promise<SessionRecord | null> {
  if (!SESSION_ID.test(id)) return null;
  try {
    const record = JSON.parse(await readFile(path.join(sessionDir(dataDir, id), RECORD), "utf8")) as SessionRecord;
    const valid =
      record.id === id &&
      record.projectName === `fitting-room-${id}` &&
      typeof record.gitCommonDir === "string" &&
      typeof record.owner?.pid === "number";
    return valid ? record : null;
  } catch {
    return null;
  }
}

export async function listRecords(dataDir: string): Promise<SessionRecord[]> {
  const names = await readdir(sessionsDir(dataDir)).catch(() => [] as string[]);
  const records = await Promise.all(names.map((name) => readRecord(dataDir, name)));
  return records.filter((record) => record !== null);
}

export const removeRecord = (dataDir: string, id: string) =>
  rm(sessionDir(dataDir, id), { recursive: true, force: true, maxRetries: 3 });

export async function isAlive(record: SessionRecord): Promise<boolean> {
  if (activeSessions.has(record.id)) return true;
  if ((await processStartedAt(record.owner.pid)) !== record.owner.startedAt) return false;
  // 이 프로세스가 열었지만 쥐고 있지 않으면 정리에 실패해 남은 것이다
  return record.owner.pid !== process.pid;
}
