import type { FrontendOption } from "@fitting-room/contract";
import { access, readdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export interface Frontend extends FrontendOption {
  /** 개발 서버를 띄우는 package.json 스크립트 이름 */
  script: string;
  /** node_modules에 있어야 하는 패키지 */
  packageName: string;
}

export type PackageManager = "pnpm" | "yarn" | "bun" | "npm";

const FRAMEWORKS: { name: string; packageName: string; command: RegExp }[] = [
  { name: "Next.js", packageName: "next", command: /(?<![\w-])next\s+dev\b/ },
  { name: "React Router", packageName: "@react-router/dev", command: /(?<![\w-])react-router\s+dev\b/ },
  { name: "Create React App", packageName: "react-scripts", command: /(?<![\w-])react-scripts\s+start\b/ },
  { name: "Vite", packageName: "vite", command: /(?<![\w-])vite(?!\s+(build|preview|optimize)\b)(?![\w-])/ },
];
const SKIP = new Set(["node_modules", "dist", "build", "out", "coverage", "target", "vendor"]);
const MAX_DEPTH = 4;

const exists = (file: string) => access(file).then(() => true, () => false);

interface PackageJson {
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  packageManager?: string;
}

async function readPackage(dir: string): Promise<PackageJson | null> {
  try {
    const value: unknown = JSON.parse(await readFile(path.join(dir, "package.json"), "utf8"));
    return value && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
}

/** React나 Vue 화면을 개발 서버로 띄우는 패키지가 아니면 null */
export async function inspect(dir: string): Promise<Omit<Frontend, "path"> | null> {
  const manifest = await readPackage(dir);
  const scripts = manifest?.scripts ?? {};
  const dependencies = { ...manifest?.devDependencies, ...manifest?.dependencies };
  if (!(dependencies["react"] || dependencies["vue"]) || dependencies["electron"]) return null;
  const names = [...new Set(["dev", "start", ...Object.keys(scripts)])];
  for (const framework of FRAMEWORKS) {
    if (!dependencies[framework.packageName]) continue;
    const direct = names.find((name) => framework.command.test(scripts[name] ?? ""));
    // "turbo dev"나 "node scripts/dev.js"처럼 감싼 스크립트는 화면의 첫 파일이 있을 때만 믿는다
    const wrapped = async () => {
      if (!scripts["dev"]) return undefined;
      const entries = ["index.html", "app", "pages", "src/app", "src/pages"];
      return (await Promise.all(entries.map((entry) => exists(path.join(dir, entry))))).some(Boolean) ? "dev" : undefined;
    };
    const script = direct ?? (await wrapped());
    if (script) return { dir, framework: framework.name, packageName: framework.packageName, script };
  }
  return null;
}

/** 연 폴더가 프론트엔드면 그것만, 아니면 아래 폴더에서 찾은 것을 모두 돌려준다 */
export async function findFrontends(root: string): Promise<Frontend[]> {
  const found: Frontend[] = [];
  const visit = async (dir: string, depth: number): Promise<void> => {
    const frontend = await inspect(dir);
    if (frontend) {
      found.push({ ...frontend, path: path.relative(root, dir) || "." });
      return;
    }
    if (depth === MAX_DEPTH) return;
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    const folders = entries.filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && !SKIP.has(entry.name));
    await Promise.all(folders.map((entry) => visit(path.join(dir, entry.name), depth + 1)));
  };
  await visit(root, 0);
  return found.sort((a, b) => a.path.localeCompare(b.path));
}

const LOCK_FILES: [string, PackageManager][] = [
  ["pnpm-lock.yaml", "pnpm"],
  ["yarn.lock", "yarn"],
  ["bun.lock", "bun"],
  ["bun.lockb", "bun"],
  ["package-lock.json", "npm"],
];

/** 프로젝트 폴더에서 저장소 맨 위까지 */
export async function foldersUp(dir: string): Promise<string[]> {
  const folders: string[] = [];
  for (let current = dir; ; current = path.dirname(current)) {
    if (current === os.homedir() && current !== dir) return folders;
    folders.push(current);
    if (current === path.dirname(current) || (await exists(path.join(current, ".git")))) return folders;
  }
}

/** 가장 가까운 lock 파일로 정한다. dir은 패키지를 설치하는 폴더다 */
export async function findPackageManager(projectDir: string): Promise<{ name: PackageManager; dir: string }> {
  const folders = await foldersUp(projectDir);
  for (const dir of folders) {
    for (const [file, name] of LOCK_FILES) if (await exists(path.join(dir, file))) return { name, dir };
  }
  for (const dir of folders) {
    const name = /^(pnpm|yarn|bun|npm)@/.exec((await readPackage(dir))?.packageManager ?? "")?.[1];
    if (name) return { name: name as PackageManager, dir };
  }
  return { name: "npm", dir: projectDir };
}

export async function isInstalled(projectDir: string, packageName: string): Promise<boolean> {
  for (const dir of await foldersUp(projectDir)) {
    if (await exists(path.join(dir, "node_modules", packageName, "package.json"))) return true;
    if (await exists(path.join(dir, ".pnp.cjs"))) return true;
  }
  return false;
}
