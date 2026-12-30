import { chmodSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { projectEnv } from "../src/processes";
import { temporaryDir, write } from "./helpers";

async function envFrom(script: string) {
  const dir = temporaryDir();
  write(dir, { shell: `#!/bin/sh\n${script}\n` });
  chmodSync(path.join(dir, "shell"), 0o755);
  const warnings: string[] = [];
  const env = await projectEnv(dir, (message) => warnings.push(message), { SHELL: path.join(dir, "shell"), PATH: "/usr/bin:/bin", PORT: "1" });
  return { env, warnings };
}

it.skipIf(process.platform === "win32")("늦게 켜지는 셸도 기다려 PATH를 가져온다", async () => {
  const { env, warnings } = await envFrom('sleep 6; PATH="/my/node/bin:$PATH"; eval "$2"');
  expect(env.PATH).toBe("/my/node/bin:/usr/bin:/bin");
  expect(env.PORT).toBeUndefined();
  expect(warnings).toEqual([]);
}, 20_000);

it.skipIf(process.platform === "win32")("셸이 실패하면 알리고 원래 PATH를 쓴다", async () => {
  const { env, warnings } = await envFrom("exit 1");
  expect(env.PATH).toBe("/usr/bin:/bin");
  expect(warnings).toHaveLength(1);
});
