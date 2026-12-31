import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { EditResult } from "@fitting-room/contract";
import { Refusal } from "./errors";
import { mergeLines } from "./merge";
import type { Project } from "./project";

type FileChange = EditResult["files"][number];

/** 앱이 만드는 스타일 파일. 없는 것과 빈 것을 같게 보고, 비면 지운다 */
export const isOwn = (file: string) => /(^|\/)fitting-room(\.module)?\.css$/.test(file);

function put(project: Project, file: string, text: string, write = writeFileSync as (path: string, text: string) => void): void {
  const target = path.join(project.root, file);
  if (isOwn(file) && text === "") rmSync(target, { force: true });
  else write(target, text);
}

function read(project: Project, file: string): string | null {
  if (isOwn(file) && !existsSync(path.join(project.root, file))) return project.isPlace(file) ? "" : null;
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
      // 이름을 바꿔 끼우면 에디터나 개발 서버가 다른 파일로 볼 수 있어 제자리에 쓴다
      put(project, change.file, change.after, write);
    }
  } catch (error) {
    const stuck: string[] = [];
    for (const { file, before } of touched) {
      try {
        put(project, file, before);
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

/** 수정한 뒤에 사용자가 같은 파일을 고쳤어도, 그 내용은 두고 수정한 줄만 옮긴다 */
function replay(project: Project, edits: EditResult[]): { files: FileChange[]; conflicts: string[] } {
  const texts = new Map<string, { before: string; after: string }>();
  const conflicts = new Set<string>();
  const goals = new Map(edits.flatMap(({ files }) => files.map(({ file, after }) => [file, after] as const)));
  // git으로 되돌린 것처럼 이미 끝 모양이면 할 일이 없다
  const settled = new Set([...goals].filter(([file, goal]) => readOrNull(project, file) === goal).map(([file]) => file));
  for (const { files } of edits) {
    for (const { file, before, after } of files) {
      if (settled.has(file)) continue;
      if (conflicts.has(file)) continue;
      const known = texts.get(file);
      const now = known?.after ?? readOrNull(project, file);
      const next = now === null ? null : mergeLines(before, now, after);
      if (now === null || next === null) conflicts.add(file);
      else texts.set(file, { before: known?.before ?? now, after: next });
    }
  }
  const changed = [...texts].filter(([file, { before, after }]) => before !== after && !conflicts.has(file));
  return { files: changed.map(([file, change]) => ({ file, ...change })), conflicts: [...conflicts] };
}

function readOrNull(project: Project, file: string): string | null {
  try {
    return read(project, file);
  } catch {
    return null;
  }
}

function write(project: Project, edits: EditResult[]): FileChange[] {
  const { files, conflicts } = replay(project, edits);
  if (conflicts.length > 0) {
    throw new Refusal(`${conflicts.join(", ")}에서 앱이 바꾼 줄을 그사이 다른 곳에서 고쳐 덮어쓰지 않았습니다. 파일을 직접 확인해 주세요.`);
  }
  writeAll(project, files);
  return files;
}

export const revertAll = (project: Project, edits: EditResult[]): FileChange[] => write(project, edits.toReversed().map(reversed));

/** 프로젝트 하나의 수정 기록 */
export class History {
  private readonly done: EditResult[] = [];
  private readonly undone: EditResult[] = [];

  get edits(): EditResult[] {
    return [...this.done];
  }

  commit(project: Project, edit: EditResult): void {
    writeAll(project, edit.files);
    this.done.push(edit);
    this.undone.length = 0;
  }

  undo(project: Project): EditResult | null {
    const edit = this.done.at(-1);
    if (!edit) return null;
    const files = write(project, [reversed(edit)]);
    this.undone.push(this.done.pop()!);
    return { editId: edit.editId, files };
  }

  redo(project: Project): EditResult | null {
    const edit = this.undone.at(-1);
    if (!edit) return null;
    const files = write(project, [edit]);
    this.done.push(this.undone.pop()!);
    return { editId: edit.editId, files };
  }

  changes(project: Project): FileChange[] {
    const { files, conflicts } = replay(project, this.done.toReversed().map(reversed));
    // 앱의 변경만 가려낼 수 없는 파일은 처음 고치기 전과 견준다
    const rest = conflicts.map((file) => ({
      file,
      before: this.done.flatMap((edit) => edit.files).find((change) => change.file === file)!.before,
      after: readOrNull(project, file) ?? "",
    }));
    return [...files.map(({ file, before, after }) => ({ file, before: after, after: before })), ...rest];
  }
}
