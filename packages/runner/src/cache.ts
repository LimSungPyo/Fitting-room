import { exec, lines } from "./exec";

export interface CacheEntry {
  id: string;
  parents: string[];
}

export function parseCacheUsage(text: string): CacheEntry[] {
  return text
    .split(/\n\s*\n/)
    .map((block) => {
      const fields = new Map(
        lines(block).map((line) => {
          const [, key = "", value = ""] = /^([^:]+):\s*(.*)$/.exec(line) ?? [];
          return [key, value] as const;
        }),
      );
      const parents = fields.get("Parents") ?? fields.get("Parent") ?? "";
      return { id: fields.get("ID") ?? "", parents: parents.split(/[\s,;]+/).filter(Boolean) };
    })
    .filter((entry) => entry.id !== "");
}

/** 자식이 남아 있으면 부모는 지워지지 않으므로 자식부터 늘어놓는다 */
export function childrenFirst(entries: CacheEntry[]): string[] {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const visited = new Set<string>();
  const parentsFirst: string[] = [];
  const visit = (id: string) => {
    const entry = byId.get(id);
    if (!entry || visited.has(id)) return;
    visited.add(id);
    entry.parents.forEach(visit);
    parentsFirst.push(id);
  };
  entries.forEach((entry) => visit(entry.id));
  return parentsFirst.reverse();
}

export interface BuildRecord {
  ref: string;
  created_at: string;
  completed_at?: string;
}

// Docker 가상 머신의 시계가 조금 어긋나도 겹친 빌드를 놓치지 않게 한다
const CLOCK_SLACK_MS = 2_000;

/** 우리 빌드가 도는 동안 겹쳐 돈 빌드 */
export const overlapping = (records: BuildRecord[], from: number, to: number) =>
  records.filter(
    (record) =>
      Date.parse(record.created_at) <= to + CLOCK_SLACK_MS &&
      (!record.completed_at || Date.parse(record.completed_at) >= from - CLOCK_SLACK_MS),
  );

const listCache = async () => {
  const usage = await exec("docker", ["buildx", "du", "--verbose"]);
  return usage.code === 0 ? parseCacheUsage(usage.stdout) : null;
};

/**
 * 빌드 전후의 캐시 목록을 비교해 새로 생긴 항목을 지운다.
 * 겹쳐 돈 빌드가 하나라도 남의 것이면 새 항목의 주인을 알 수 없으므로 지우지 않고 알린다.
 */
export class BuildCacheTracker {
  readonly #before: Set<string> | null;
  readonly #startedAt = Date.now();
  readonly #sessionId: string;

  private constructor(sessionId: string, before: CacheEntry[] | null) {
    this.#sessionId = sessionId;
    this.#before = before && new Set(before.map((entry) => entry.id));
  }

  static async start(sessionId: string): Promise<BuildCacheTracker> {
    return new BuildCacheTracker(sessionId, await listCache());
  }

  /** 사용자에게 알릴 문장을 돌려준다 */
  async removeOwn(): Promise<string | null> {
    const after = await listCache();
    const finishedAt = Date.now();
    if (!this.#before || !after) return "빌드 캐시 목록을 읽지 못해 이번 빌드가 만든 캐시를 지우지 않았습니다.";
    const created = after.filter((entry) => !this.#before!.has(entry.id));
    if (created.length === 0) return null;
    if (!(await this.#isOnlyOurs(finishedAt))) {
      return `빌드 캐시 ${created.length}개가 이번 빌드의 것인지 확실하지 않아 지우지 않았습니다.`;
    }
    for (const id of childrenFirst(created)) {
      await exec("docker", ["buildx", "prune", "--force", "--all", "--filter", `id=${id}`]);
    }
    const remaining = new Set((await listCache())?.map((entry) => entry.id));
    const left = created.filter((entry) => remaining.has(entry.id)).length;
    return left > 0 ? `이번 빌드가 만든 캐시 ${left}개는 사용 중이라 지우지 못했습니다.` : null;
  }

  async #isOnlyOurs(finishedAt: number): Promise<boolean> {
    const history = await exec("docker", ["buildx", "history", "ls", "--no-trunc", "--format", "json"]);
    if (history.code !== 0) return false;
    let records: BuildRecord[];
    try {
      records = lines(history.stdout).map((line) => JSON.parse(line) as BuildRecord);
    } catch {
      return false;
    }
    const during = overlapping(records, this.#startedAt, finishedAt);
    if (during.length === 0) return false;
    const owned = await Promise.all(
      during.map(async (record) => {
        const ref = record.ref.split("/").at(-1)!;
        const detail = await exec("docker", ["buildx", "history", "inspect", ref]);
        // 세션 id는 빌드 라벨로만 들어가는 임의의 값이라 우리 빌드에만 나온다
        return detail.code === 0 && detail.stdout.includes(this.#sessionId);
      }),
    );
    return owned.every(Boolean);
  }
}
