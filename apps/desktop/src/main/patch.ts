import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { structuredPatch } from "diff";
import type { FileChange } from "../shared/ipc";

const run = promisify(execFile);

/** 저장소 루트에서 연 폴더까지의 경로. 루트면 빈 문자열, 하위 폴더면 "apps/shop/"처럼 끝에 /가 붙는다. */
export async function repositoryPrefix(dir: string): Promise<string> {
  const { stdout } = await run("git", ["rev-parse", "--show-prefix"], { cwd: dir }).catch(() => {
    throw new Error("원본 폴더의 Git 저장소를 찾지 못했습니다.");
  });
  return stdout.replace(/\r?\n$/, "");
}

/** 따옴표나 제어 문자가 든 경로는 git이 읽는 방식대로 감싼다. 한글과 공백은 그대로 둬도 된다. */
function quote(path: string): string {
  if (!/["\\\x00-\x1f\x7f]/.test(path)) return path;
  const escaped = path.replace(/["\\\x00-\x1f\x7f]/g, (char) =>
    char === '"' || char === "\\" ? `\\${char}` : `\\${char.charCodeAt(0).toString(8).padStart(3, "0")}`,
  );
  return `"${escaped}"`;
}

/** 저장소 루트에서 `git apply`로 적용할 수 있는 패치를 만든다. prefix는 repositoryPrefix의 결과다. */
export function createPatch(files: FileChange[], prefix: string): string {
  return files
    .map(({ file, before, after }) => {
      const from = quote(`a/${prefix}${file}`);
      const to = quote(`b/${prefix}${file}`);
      // 이름에 공백이 있으면 뒤에 탭이 있어야 어디까지가 이름인지 안다.
      const end = file.includes(" ") || prefix.includes(" ") ? "\t" : "";
      const { hunks } = structuredPatch(from, to, before, after, undefined, undefined, { context: 3 });
      const body = hunks.flatMap(({ oldStart, oldLines, newStart, newLines, lines }) => [
        `@@ -${oldStart},${oldLines} +${newStart},${newLines} @@`,
        ...lines,
      ]);
      return [`diff --git ${from} ${to}`, `--- ${from}${end}`, `+++ ${to}${end}`, ...body, ""].join("\n");
    })
    .join("");
}
