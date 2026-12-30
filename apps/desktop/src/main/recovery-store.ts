import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, writeSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { RecoveryItem } from "../shared/ipc";

const fileSchema = z.object({
  version: z.literal(2),
  name: z.string(),
  projectDir: z.string(),
  savedAt: z.number(),
  edits: z
    .array(
      z.object({
        editId: z.string(),
        files: z.array(z.object({ file: z.string(), before: z.string(), after: z.string() })),
      }),
    )
    .min(1),
});
export type RecoveryData = Omit<z.infer<typeof fileSchema>, "version">;

/**
 * 앱이 코드를 바꾼 기록을 앱 데이터 폴더에 둔다.
 * 앱이 갑자기 꺼져도 다음 실행 때 앱이 바꾼 것만 되돌릴 수 있다.
 */
export class RecoveryStore {
  readonly #dir: string;

  constructor(userDataDir: string) {
    this.#dir = join(userDataDir, "recovery");
  }

  save(id: string, data: RecoveryData): void {
    mkdirSync(this.#dir, { recursive: true, mode: 0o700 });
    // 쓰는 도중 꺼져도 바로 앞의 복구본이 남도록 임시 파일에 다 쓴 뒤 바꾼다.
    const temporary = `${this.#file(id)}.tmp`;
    const file = openSync(temporary, "w", 0o600);
    try {
      writeSync(file, JSON.stringify({ version: 2, ...data }));
      fsyncSync(file);
    } finally {
      closeSync(file);
    }
    renameSync(temporary, this.#file(id));
  }

  read(id: string): RecoveryData {
    return fileSchema.parse(JSON.parse(readFileSync(this.#file(id), "utf8")));
  }

  remove(id: string): void {
    rmSync(this.#file(id), { force: true });
    rmSync(`${this.#file(id)}.tmp`, { force: true });
  }

  /** 최근 것부터 돌려준다. 읽지 못한 파일은 지우지 않고 건너뛴다. */
  list(): RecoveryItem[] {
    if (!existsSync(this.#dir)) return [];
    return readdirSync(this.#dir)
      .filter((name) => name.endsWith(".json"))
      .flatMap((name) => {
        const id = name.slice(0, -".json".length);
        try {
          const { name, projectDir, savedAt, edits } = this.read(id);
          const files = new Set(edits.flatMap((edit) => edit.files.map((change) => change.file)));
          return [{ id, name, projectDir, savedAt, fileCount: files.size }];
        } catch (error) {
          console.warn(`복구 파일을 읽지 못했습니다: ${name}`, error);
          return [];
        }
      })
      .sort((a, b) => b.savedAt - a.savedAt);
  }

  #file(id: string): string {
    return join(this.#dir, `${id}.json`);
  }
}
