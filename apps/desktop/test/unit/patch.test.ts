import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createPatch, repositoryPrefix } from "../../src/main/patch";

let root: string;
const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8" });

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "fitting-room-patch-"));
  git("init", "-q");
  // 개발자 PC의 전역 설정이 줄바꿈을 바꾸지 않게 한다.
  git("config", "core.autocrlf", "false");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** 원본을 써 두고, 실제 git으로 확인하고 적용한 결과가 바이트까지 같은지 본다. */
async function check(folder: string, files: { file: string; before: string; after: string }[]): Promise<void> {
  const dir = join(root, folder);
  mkdirSync(dir, { recursive: true });
  for (const { file, before } of files) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), before);
  }
  git("add", "-A");
  const patch = join(root, ".git", "test.patch");
  writeFileSync(patch, createPatch(files, await repositoryPrefix(dir)));
  git("apply", "--check", patch);
  git("apply", "--index", patch);
  for (const { file, after } of files) {
    expect(readFileSync(join(dir, file)).equals(Buffer.from(after))).toBe(true);
  }
}

const lines = (count: number) => Array.from({ length: count }, (_, index) => `줄 ${index + 1}\n`).join("");

it("저장소 루트를 연 경우", () => check("", [{ file: "src/a.tsx", before: "a\nb\nc\n", after: "a\nB\nc\n" }]));

it("저장소의 하위 폴더를 연 경우, 여러 파일과 떨어진 여러 곳", async () => {
  const before = lines(40);
  await check("examples/sample-shop", [
    { file: "src/ui/button.tsx", before, after: before.replace("줄 2\n", "바뀜\n추가\n").replace("줄 35\n", "") },
    { file: "app/page.tsx", before: "x\n", after: "y\n" },
  ]);
});

it("한글과 공백이 든 폴더·파일 이름, 한글 내용", () =>
  check("예제 모음/가게", [{ file: "화면/주문 버튼.tsx", before: "주문하기\n둘러보기\n", after: "주문하기\n살펴보기 🙂\n" }]));

it("따옴표와 역슬래시가 든 이름", () => check('a"b', [{ file: "c\\d.tsx", before: "1\n", after: "2\n" }]));

it.each([
  ["그대로 없음", "a\nb", "a\nB"],
  ["생김", "a\nb", "a\nb\n"],
  ["사라짐", "a\nb\n", "a\nb"],
  ["앞쪽만 바뀜", "a\nb\nc", "A\nb\nc"],
])("파일 끝 줄바꿈: %s", (_name, before, after) => check("shop", [{ file: "a.tsx", before, after }]));

it.each([
  ["전부 CRLF", "a\r\nb\r\nc\r\n", "a\r\nB\r\nc\r\n"],
  ["끝 줄바꿈 없는 CRLF", "a\r\nb", "a\r\nB"],
  ["LF와 섞임", "a\r\nb\nc\r\n", "a\r\nB\nc\r\nd\r\n"],
])("CRLF: %s", (_name, before, after) => check("shop", [{ file: "a.tsx", before, after }]));

it("Git 저장소가 아니면 이유를 알린다", async () => {
  rmSync(join(root, ".git"), { recursive: true });
  await expect(repositoryPrefix(root)).rejects.toThrow("Git 저장소를 찾지 못했습니다");
});
