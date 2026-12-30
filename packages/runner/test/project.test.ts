import path from "node:path";
import { describe, expect, it } from "vitest";
import { findFrontends, findPackageManager, inspect, isInstalled } from "../src/project";
import { temporaryDir, write } from "./helpers";

const react = { react: "19" };

describe("프론트엔드 찾기", () => {
  it.each([
    ["Next.js", { scripts: { dev: "next dev -p 4000" }, dependencies: { ...react, next: "16" } }, "dev"],
    ["Vite", { scripts: { dev: "vite --host" }, dependencies: react, devDependencies: { vite: "8" } }, "dev"],
    ["Vite", { scripts: { build: "vite build", start: "vite" }, dependencies: react, devDependencies: { vite: "8" } }, "start"],
    ["Next.js", { scripts: { dev: "turbo watch", "dev:web": "dotenv -- next dev", start: "next start" }, dependencies: { ...react, next: "16" } }, "dev:web"],
    ["Vite", { scripts: { dev: "vite" }, dependencies: { vue: "3" }, devDependencies: { vite: "5" } }, "dev"],
    ["Create React App", { scripts: { start: "react-scripts start" }, dependencies: { ...react, "react-scripts": "5" } }, "start"],
  ])("%s: %j", async (framework, manifest, script) => {
    const dir = temporaryDir();
    write(dir, { "package.json": manifest });
    expect(await inspect(dir)).toMatchObject({ framework, script });
  });

  it.each([
    ["React도 Vue도 아님", { scripts: { dev: "vite" }, dependencies: { svelte: "5", vite: "8" } }],
    ["라이브러리 빌드", { scripts: { dev: "vite build --watch" }, dependencies: { ...react, vite: "8" } }],
    ["Electron 앱", { scripts: { dev: "electron-vite dev" }, dependencies: { ...react, vite: "8", electron: "45" } }],
    ["백엔드", { scripts: { dev: "nest start --watch" }, dependencies: { "@nestjs/core": "11" } }],
  ])("고르지 않는다: %s", async (_name, manifest) => {
    const dir = temporaryDir();
    write(dir, { "package.json": manifest });
    expect(await inspect(dir)).toBeNull();
  });

  it("감싼 dev 스크립트는 화면의 첫 파일이 있을 때만 믿는다", async () => {
    const dir = temporaryDir();
    write(dir, { "package.json": { scripts: { dev: "node dev.js" }, dependencies: { ...react, vite: "8" } } });
    expect(await inspect(dir)).toBeNull();
    write(dir, { "index.html": "" });
    expect(await inspect(dir)).toMatchObject({ script: "dev" });
  });

  it("모노레포에서 모두 찾되 node_modules와 백엔드는 뺀다", async () => {
    const root = temporaryDir();
    const next = { scripts: { dev: "next dev" }, dependencies: { ...react, next: "16" } };
    write(root, {
      "package.json": { scripts: { dev: "turbo dev" } },
      "apps/web/package.json": next,
      "apps/admin/package.json": next,
      "apps/api/package.json": { scripts: { dev: "nest start" } },
      "node_modules/x/package.json": next,
      "깨진/package.json": "{",
    });
    expect((await findFrontends(root)).map((item) => item.path)).toEqual(["apps/admin", "apps/web"]);
    expect((await findFrontends(path.join(root, "apps/web"))).map((item) => item.path)).toEqual(["."]);
  });
});

it("가장 가까운 lock 파일로 패키지 매니저를 정하고, 저장소 밖은 보지 않는다", async () => {
  const root = temporaryDir();
  write(root, { "yarn.lock": "", "repo/.git/HEAD": "", "repo/pnpm-lock.yaml": "", "repo/apps/web/package.json": {}, "repo/examples/a/package-lock.json": "{}", "other/.git/HEAD": "", "other/package.json": { packageManager: "bun@1.3.0" } });
  expect(await findPackageManager(path.join(root, "repo/apps/web"))).toEqual({ name: "pnpm", dir: path.join(root, "repo") });
  expect(await findPackageManager(path.join(root, "repo/examples/a"))).toEqual({ name: "npm", dir: path.join(root, "repo/examples/a") });
  expect(await findPackageManager(path.join(root, "other"))).toEqual({ name: "bun", dir: path.join(root, "other") });
});

it("위 폴더에 설치된 패키지도 찾는다", async () => {
  const root = temporaryDir();
  write(root, { ".git/HEAD": "", "apps/web/package.json": {} });
  const web = path.join(root, "apps/web");
  expect(await isInstalled(web, "next")).toBe(false);
  write(root, { "node_modules/next/package.json": {} });
  expect(await isInstalled(web, "next")).toBe(true);
});
