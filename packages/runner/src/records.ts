import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { startedAt, treeOf } from "./processes";

interface ProcessId {
  pid: number;
  /** pid는 재사용되므로 시작 시각까지 함께 비교한다 */
  startedAt: string;
}

/** 앱이 띄운 개발 서버 하나. 앱이 갑자기 꺼지면 다음 실행 때 이것을 보고 끈다 */
export interface ServerRecord {
  id: string;
  projectDir: string;
  owner: ProcessId;
  server: ProcessId;
}

const folder = (dataDir: string) => path.join(dataDir, "servers");
const fileOf = (dataDir: string, id: string) => path.join(folder(dataDir), `${id}.json`);

export async function identify(pid: number): Promise<ProcessId> {
  return { pid, startedAt: (await startedAt(pid)) ?? "" };
}

export async function saveRecord(dataDir: string, record: ServerRecord): Promise<void> {
  await mkdir(folder(dataDir), { recursive: true, mode: 0o700 });
  const file = fileOf(dataDir, record.id);
  await writeFile(`${file}.tmp`, JSON.stringify(record), { mode: 0o600 });
  await rename(`${file}.tmp`, file);
}

export const removeRecord = (dataDir: string, id: string) => rm(fileOf(dataDir, id), { force: true });

export async function listRecords(dataDir: string): Promise<ServerRecord[]> {
  const names = await readdir(folder(dataDir)).catch(() => [] as string[]);
  const records = await Promise.all(
    names.filter((name) => name.endsWith(".json")).map(async (name) => {
      try {
        const record = JSON.parse(await readFile(path.join(folder(dataDir), name), "utf8")) as ServerRecord;
        const valid = `${record.id}.json` === name && record.owner.pid > 1 && record.server.pid > 1 && !!record.server.startedAt;
        return valid ? record : null;
      } catch {
        return null;
      }
    }),
  );
  return records.filter((record) => record !== null);
}

export const isAlive = async ({ pid, startedAt: expected }: ProcessId) => (await startedAt(pid)) === expected;

/** 남의 프로세스를 끄지 않도록 앱이 띄운 것이 맞을 때만 true */
export async function isOurs({ pid, startedAt: expected }: ProcessId): Promise<boolean> {
  const now = await startedAt(pid);
  // 맨 위 프로세스가 죽어도 그룹이 남아 있는 동안에는 같은 번호가 다시 쓰이지 않는다
  return now === null ? (await treeOf(pid)).length > 0 : now === expected;
}
