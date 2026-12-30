import { execFile, execFileSync, spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { cpSync, realpathSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { basename, join } from "node:path";
import { promisify } from "node:util";

const SAMPLE = join(import.meta.dirname, "../../../../examples/sample-shop");

export interface SampleShop {
  /** Git 저장소로 만든 원본. 앱은 이 폴더를 연다 */
  originalDir: string;
  projectDir: string;
  url: string;
  stop(): Promise<void>;
}

async function freePort(): Promise<number> {
  for (let port = 46_900; port < 47_000; port += 1) {
    const free = await new Promise<boolean>((resolve) => {
      const probe = createServer();
      probe.once("error", () => resolve(false));
      probe.listen(port, () => probe.close(() => resolve(true)));
    });
    if (free) return port;
  }
  throw new Error("비어 있는 포트가 없습니다.");
}

async function stopGroup(server: ChildProcess): Promise<void> {
  if (server.exitCode !== null || server.signalCode !== null) return;
  const closed = new Promise((resolve) => server.once("close", resolve));
  process.kill(-server.pid!, "SIGKILL");
  await closed;
}

/** 아직 없는 실제 runner 대신 샘플 사본을 Docker 없이 띄운다. */
export async function startSampleShop(root: string): Promise<SampleShop> {
  const base = realpathSync(root);
  const originalDir = join(base, "repo", "examples", "sample-shop");
  const projectDir = join(base, "worktree");
  const filter = (path: string) => !["node_modules", ".next"].includes(basename(path));
  cpSync(SAMPLE, originalDir, { recursive: true, filter });
  cpSync(SAMPLE, projectDir, { recursive: true, filter });
  execFileSync("git", ["init", "-q", join(base, "repo")]);
  await promisify(execFile)("npm", ["install", "--no-audit", "--no-fund", "--prefer-offline"], { cwd: projectDir });

  const port = await freePort();
  const url = `http://localhost:${port}`;
  let log = "";
  const server = spawn(join(projectDir, "node_modules/.bin/next"), ["dev", "-p", String(port)], {
    cwd: projectDir,
    detached: true,
    env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1", NODE_ENV: "development" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stdout.on("data", (data) => (log += String(data)));
  server.stderr.on("data", (data) => (log += String(data)));
  const stop = async () => {
    await stopGroup(server);
    rmSync(join(base, "worktree"), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  const deadline = Date.now() + 60_000;
  while (!(await fetch(url).then((response) => response.ok, () => false))) {
    if (server.exitCode !== null || Date.now() > deadline) {
      await stop();
      throw new Error(`샘플 서버가 뜨지 않았습니다.\n${log}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  return { originalDir, projectDir, url, stop };
}
