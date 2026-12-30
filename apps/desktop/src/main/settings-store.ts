import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { z } from "zod";
import type { RecentProject, Settings } from "../shared/ipc";
import type { AssistantSettings } from "../shared/agents";
import { agentSchema, deviceSchema, layoutSchema } from "./validate";

const MAX_RECENTS = 10;

const DEFAULT_SETTINGS: Settings = {
  device: "pc",
  layout: { leftWidth: 320, leftCollapsed: false, bottomHeight: 260, bottomCollapsed: false },
  assistant: { on: false, agent: null, agreed: [] },
};

const assistantSchema = z
  .union([
    z.object({ on: z.boolean(), agent: agentSchema.nullable(), agreed: z.array(agentSchema) }),
    // 0.3.0은 Claude를 켰는지만 적었다
    z.boolean().transform((on): AssistantSettings => ({ on, agent: null, agreed: on ? ["claude"] : [] })),
  ])
  .default(DEFAULT_SETTINGS.assistant);

const fileSchema = z.object({
  version: z.literal(1),
  settings: z.object({ device: deviceSchema, layout: layoutSchema, assistant: assistantSchema }),
  recents: z.array(z.object({ dir: z.string(), openedAt: z.number() })),
});
type FileData = z.infer<typeof fileSchema>;

export class SettingsStore {
  readonly #file: string;
  #data: FileData;

  constructor(userDataDir: string) {
    this.#file = join(userDataDir, "settings.json");
    this.#data = this.#read();
  }

  get settings(): Settings {
    return this.#data.settings;
  }

  get recents(): RecentProject[] {
    return this.#data.recents.map((recent) => ({
      ...recent,
      name: basename(recent.dir),
      missing: !existsSync(recent.dir),
    }));
  }

  update(patch: Partial<Settings>): void {
    this.#data.settings = { ...this.#data.settings, ...patch };
    this.#write();
  }

  addRecent(dir: string): void {
    const others = this.#data.recents.filter((recent) => recent.dir !== dir);
    this.#data.recents = [{ dir, openedAt: Date.now() }, ...others].slice(0, MAX_RECENTS);
    this.#write();
  }

  removeRecent(dir: string): void {
    this.#data.recents = this.#data.recents.filter((recent) => recent.dir !== dir);
    this.#write();
  }

  #read(): FileData {
    const fresh: FileData = { version: 1, settings: structuredClone(DEFAULT_SETTINGS), recents: [] };
    if (!existsSync(this.#file)) return fresh;
    try {
      return fileSchema.parse(JSON.parse(readFileSync(this.#file, "utf8")));
    } catch (error) {
      console.warn("설정 파일을 읽지 못해 기본값으로 시작합니다.", error);
      try {
        renameSync(this.#file, `${this.#file}.broken`);
      } catch {
        // 옮기지 못해도 기본값으로 시작할 수 있다.
      }
      return fresh;
    }
  }

  #write(): void {
    try {
      mkdirSync(dirname(this.#file), { recursive: true });
      // 쓰는 도중 꺼져도 이전 설정이 남도록 임시 파일을 거친다.
      const temporary = `${this.#file}.tmp`;
      writeFileSync(temporary, JSON.stringify(this.#data, null, 2));
      renameSync(temporary, this.#file);
    } catch (error) {
      console.warn("설정을 저장하지 못했습니다.", error);
    }
  }
}
