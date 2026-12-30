import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { EditResult } from "@fitting-room/contract";
import { Refusal } from "./errors";
import type { Project } from "./project";

type FileChange = EditResult["files"][number];

function read(project: Project, file: string): string | null {
  if (project.inside(file) !== file) return null;
  const bytes = readFileSync(path.join(project.root, file));
  const text = bytes.toString("utf8");
  // UTF-8이 아닌 파일을 문자열로 되쓰면 고치지 않은 글자까지 깨진다
  return Buffer.from(text, "utf8").equals(bytes) ? text : null;
}

/** 모두 쓰거나, 하나라도 실패하면 모두 되돌린다 */
export function writeAll(project: Project, files: FileChange[], write = writeFileSync as (path: string, text: string) => void): void {
  for (const { file, before } of files) {
    const now = read(project, file);
    if (now === null) throw new Refusal(`${file}을(를) 안전하게 고칠 수 없습니다. 프로젝트 안의 UTF-8 파일만 고칩니다.`);
    if (now !== before) throw new Refusal(`${file}이(가) 그사이 밖에서 바뀌어 덮어쓰지 않았습니다. 파일을 확인해 주세요.`);
  }
  const touched: FileChange[] = [];
  try {
    for (const change of files) {
      touched.push(change);
      // 이름을 바꿔 끼우면 파일 하나만 연결한 Docker 볼륨에서 변경이 보이지 않아 제자리에 쓴다
      write(path.join(project.root, change.file), change.after);
    }
  } catch (error) {
    const stuck: string[] = [];
    for (const { file, before } of touched) {
      try {
        writeFileSync(path.join(project.root, file), before);
      } catch {
        if (read(project, file) !== before) stuck.push(file);
      }
    }
    if (stuck.length > 0) throw new Error(`파일을 쓰지 못했고 ${stuck.join(", ")}은(는) 되돌리지도 못했습니다.`, { cause: error });
    throw new Error("파일을 쓰지 못해 모두 원래대로 되돌렸습니다.", { cause: error });
  }
}

const reversed = ({ editId, files }: EditResult): EditResult => ({
  editId,
  files: files.map(({ file, before, after }) => ({ file, before: after, after: before })),
});

/** 프로젝트 하나의 수정 기록 */
export class History {
  private readonly done: EditResult[] = [];
  private readonly undone: EditResult[] = [];
  private readonly originals = new Map<string, string>();

  commit(project: Project, edit: EditResult): void {
    writeAll(project, edit.files);
    for (const { file, before } of edit.files) if (!this.originals.has(file)) this.originals.set(file, before);
    this.done.push(edit);
    this.undone.length = 0;
  }

  undo(project: Project): EditResult | null {
    const edit = this.done.at(-1);
    if (!edit) return null;
    const back = reversed(edit);
    writeAll(project, back.files);
    this.undone.push(this.done.pop()!);
    return back;
  }

  redo(project: Project): EditResult | null {
    const edit = this.undone.at(-1);
    if (!edit) return null;
    writeAll(project, edit.files);
    this.done.push(this.undone.pop()!);
    return edit;
  }

  changes(project: Project): FileChange[] {
    return [...this.originals].flatMap(([file, before]) => {
      const inside = project.inside(file) === file;
      const after = inside ? readFileSync(path.join(project.root, file), "utf8") : "";
      return after === before ? [] : [{ file, before, after }];
    });
  }
}
