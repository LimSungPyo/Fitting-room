import type { PickedElement, SourceLocation } from "@fitting-room/contract";
import { diffLines } from "diff";
import type { FileChange } from "../shared/ipc";

/** 파일을 고친 뒤 원래 줄이 몇 번째 줄로 옮겨 갔는지 찾는다. 바뀐 줄은 같은 묶음 안의 같은 순서로 본다. */
export function remapLine(before: string, after: string, line: number): number {
  let oldLine = 1;
  let newLine = 1;
  const parts = diffLines(before, after);
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index]!;
    if (part.added) {
      newLine += part.count;
      continue;
    }
    if (line < oldLine + part.count) {
      if (!part.removed) return newLine + (line - oldLine);
      const next = parts[index + 1];
      const replaced = next?.added ? next.count : 0;
      return newLine + Math.min(line - oldLine, Math.max(0, replaced - 1));
    }
    oldLine += part.count;
    if (!part.removed) newLine += part.count;
  }
  return newLine;
}

/** 코드를 고친 뒤에도 같은 요소에 이어서 스타일을 입힐 수 있게 선택의 코드 위치를 옮긴다. */
export function remapPicked(picked: PickedElement, files: FileChange[]): PickedElement {
  const move = (location: SourceLocation | null): SourceLocation | null => {
    const file = location && files.find((candidate) => candidate.file === location.file);
    if (!location || !file) return location;
    return { ...location, line: remapLine(file.before, file.after, location.line) };
  };
  return { ...picked, chain: picked.chain.map((item) => ({ ...item, location: move(item.location) })) };
}
