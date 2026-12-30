import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

export const temporaryDir = (name: string) => realpathSync(mkdtempSync(path.join(os.tmpdir(), `fitting-room-${name}-`)));

export function write(root: string, files: Record<string, string>): void {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), text);
  }
}

export const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();

export function createRepository(name: string, files: Record<string, string>): string {
  const root = temporaryDir(name);
  git(root, "init", "--quiet");
  write(root, files);
  git(root, "add", "--all");
  git(root, "commit", "--quiet", "--message", "처음");
  return root;
}
