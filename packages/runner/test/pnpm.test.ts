import { existsSync, rmSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { createRunner } from "../src/index";
import { frontend, freePort, recorder, temporaryDir, write } from "./helpers";

it("pnpm 프로젝트를 띄우고, 묻지 않은 설치를 하지 않는다", async () => {
  const dir = temporaryDir();
  const port = await freePort();
  write(dir, { ...frontend(port), "pnpm-lock.yaml": "lockfileVersion: '9.0'\n" });
  rmSync(path.join(dir, "package-lock.json"));
  const runner = createRunner({ dataDir: path.join(temporaryDir(), "data") });
  const { options, questions, logs } = recorder();
  const session = await runner.open(dir, options);
  expect(session.url).toBe(`http://localhost:${port}/`);
  expect(logs()).toContain("$ pnpm run dev");
  expect(questions).toEqual([]);
  expect(existsSync(path.join(dir, "node_modules/.pnpm"))).toBe(false);
  await runner.closeAll();
  await expect(fetch(session.url)).rejects.toThrow();
});
