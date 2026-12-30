import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { connect } from "node:net";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRunner, type FittingRunner } from "../src/index";
import { identify, saveRecord } from "../src/records";
import { frontend, freePort, isRunning, recorder, temporaryDir, write } from "./helpers";

let dir: string;
let dataDir: string;
let runner: FittingRunner;
let port: number;
beforeEach(async () => {
  dir = temporaryDir();
  dataDir = path.join(temporaryDir(), "data");
  runner = createRunner({ dataDir });
  port = await freePort();
  write(dir, frontend(port));
});
afterEach(async () => {
  await runner.closeAll();
  vi.unstubAllEnvs();
});

const pids = () => JSON.parse(readFileSync(path.join(dir, "pids.json"), "utf8")) as number[];
const records = () => (existsSync(path.join(dataDir, "servers")) ? readdirSync(path.join(dataDir, "servers")) : []);

/** 사용자가 터미널에서 직접 띄운 서버 */
async function startByHand(mode = "dev") {
  const server = spawn(process.execPath, ["next", "dev", String(port), mode], { cwd: dir, stdio: "ignore", detached: true });
  await expect.poll(() => fetch(`http://localhost:${port}`).then(() => true, () => false), { timeout: 10_000 }).toBe(true);
  return () => process.kill(-server.pid!, "SIGKILL");
}

describe("열기", () => {
  it("원래 포트로 띄우고, 닫으면 자손까지 끈다", async () => {
    vi.stubEnv("PORT", "1234");
    const { options, phases, logs } = recorder();
    const session = await runner.open(dir, options);
    expect(session).toMatchObject({
      projectDir: dir, url: `http://localhost:${port}/`, attached: false, notice: null, pathMappings: [{ container: dir, project: "." }],
    });
    expect(await (await fetch(session.url)).text()).not.toContain("1234");
    expect(logs()).toContain("토큰 ***");
    expect(logs()).not.toContain("s3cret-value");
    expect(records()).toHaveLength(1);
    const running = pids();
    expect(running.every(isRunning)).toBe(true);
    await runner.close(session.id);
    expect(running.some(isRunning)).toBe(false);
    expect(records()).toEqual([]);
    expect(phases()).toEqual(["checking", "starting", "ready", "stopping", "stopped"]);
    await runner.close(session.id);
  });

  it("이미 떠 있으면 연결만 하고 닫아도 끄지 않는다", async () => {
    const stop = await startByHand();
    try {
      const { options, phases } = recorder();
      const session = await runner.open(dir, options);
      expect(session).toMatchObject({ url: `http://localhost:${port}/`, attached: true });
      expect(phases()).toEqual(["checking", "ready"]);
      expect(records()).toEqual([]);
      await runner.close(session.id);
      expect(pids().every(isRunning)).toBe(true);
    } finally {
      stop();
    }
  });

  it("배포용으로 띄운 화면에는 연결하지 않고, 포트가 겹친 이유를 알린다", async () => {
    const stop = await startByHand("production");
    try {
      await expect(runner.open(dir, recorder().options)).rejects.toThrow(`${port}번 포트에 이 프로젝트가 떠 있지만 개발 모드가 아니라`);
    } finally {
      stop();
    }
  });

  it("다른 프로그램이 포트를 쓰면 그 포트를 알린다", async () => {
    const other = createServer((_, response) => response.end("다른 앱")).listen(port);
    try {
      await expect(runner.open(dir, recorder().options)).rejects.toThrow(`${port}번 포트를 다른 프로그램이 쓰고`);
    } finally {
      other.close();
    }
  });

  it("막 켜지고 있는 서버는 새로 띄우지 않고 기다린다", async () => {
    write(dir, { "slow.mjs": `import net from "node:net";
const early = net.createServer((socket) => socket.destroy()).listen(${port});
setTimeout(() => early.close(() => { process.argv = [process.argv[0], "next", "dev", "${port}"]; import("./next/index.js"); }), 3000);` });
    const starting = spawn(process.execPath, ["slow.mjs"], { cwd: dir, stdio: "ignore", detached: true });
    try {
      await expect.poll(() => new Promise((resolve) => { const socket = connect(port, "localhost", () => { socket.destroy(); resolve(true); }).on("error", () => resolve(false)); })).toBe(true);
      const { options, phases } = recorder();
      expect(await runner.open(dir, options)).toMatchObject({ url: `http://localhost:${port}/`, attached: true });
      expect(phases()).toEqual(["checking", "starting", "ready"]);
    } finally {
      process.kill(-starting.pid!, "SIGKILL");
    }
  });

  it("여러 개면 고르게 한다", async () => {
    const root = temporaryDir();
    write(path.join(root, "apps/admin"), frontend(await freePort()));
    write(path.join(root, "apps/web"), frontend(port));
    const { options, questions } = recorder(() => path.join(root, "apps/web"));
    const session = await runner.open(root, options);
    expect(questions).toMatchObject([{ type: "frontend", options: [{ path: "apps/admin", framework: "Next.js" }, { path: "apps/web" }] }]);
    expect(session.projectDir).toBe(path.join(root, "apps/web"));
  });

  it("프론트엔드가 없으면 이유를 알린다", async () => {
    await expect(runner.open(temporaryDir(), recorder().options)).rejects.toThrow("React나 Vue 프론트엔드를 찾지 못했습니다");
  });

  it("서버가 뜨지 못하면 로그를 함께 돌려준다", async () => {
    write(dir, { "next/index.js": 'console.error("설정이 잘못됐습니다"); process.exit(1)' });
    const error = await runner.open(dir, recorder().options).catch((reason: unknown) => reason);
    expect(error).toMatchObject({ message: expect.stringContaining("뜨지 못하고 꺼졌습니다"), detail: expect.stringContaining("설정이 잘못됐습니다") });
    expect(records()).toEqual([]);
  });

  it("뜬 뒤에 스스로 꺼지면 알린다", async () => {
    const { options, events } = recorder();
    await runner.open(dir, options);
    process.kill(pids()[0]!, "SIGKILL");
    await expect.poll(() => events.some((event) => event.type === "exited"), { timeout: 5_000 }).toBe(true);
  });
});

it("패키지가 없으면 설치하지 않고 어디서 무엇을 실행할지 알린다", async () => {
  rmSync(path.join(dir, "node_modules"), { recursive: true });
  await expect(runner.open(dir, recorder().options)).rejects.toThrow(`${dir}에서 npm install을 실행한`);
  expect(existsSync(path.join(dir, "node_modules"))).toBe(false);
});

describe("취소와 정리", () => {
  it("띄우는 도중 취소하면 서버를 끄고 AbortError로 끝난다", async () => {
    write(dir, { "next/index.js": 'import { writeFileSync } from "node:fs"; writeFileSync("pids.json", `[${process.pid}]`); process.on("SIGTERM", () => {}); setInterval(() => {}, 1000)' });
    const abort = new AbortController();
    const { options, phases } = recorder();
    const opening = runner.open(dir, { ...options, signal: abort.signal });
    opening.catch(() => {});
    await expect.poll(() => existsSync(path.join(dir, "pids.json")), { timeout: 10_000 }).toBe(true);
    await expect.poll(() => pids()).toHaveLength(1);
    abort.abort();
    await expect(opening).rejects.toMatchObject({ name: "AbortError" });
    // SIGTERM을 무시하는 서버도 끝까지 끈다
    expect(isRunning(pids()[0]!)).toBe(false);
    expect(phases().slice(-2)).toEqual(["stopping", "stopped"]);
    expect(records()).toEqual([]);
  });

  it("묻는 도중에도 취소할 수 있다", async () => {
    const root = temporaryDir();
    write(path.join(root, "a"), frontend(1));
    write(path.join(root, "b"), frontend(2));
    const abort = new AbortController();
    const opening = runner.open(root, { onEvent: () => {}, ask: () => new Promise(() => {}), signal: abort.signal });
    setTimeout(() => abort.abort(), 200);
    await expect(opening).rejects.toMatchObject({ name: "AbortError" });
  });

  it("앱이 갑자기 꺼져 남은 서버만 끄고, 번호만 같은 남의 프로세스는 둔다", async () => {
    const stop = await startByHand();
    const server = await identify(pids()[0]!);
    const gone = { pid: 999_999, startedAt: "예전" };
    try {
      await saveRecord(dataDir, { id: "reused", projectDir: dir, owner: gone, server: { ...server, startedAt: "다른 때" } });
      expect(await runner.cleanupLeftovers()).toEqual({ removed: [] });
      expect(isRunning(server.pid)).toBe(true);

      await saveRecord(dataDir, { id: "other-app", projectDir: dir, owner: await identify(process.ppid), server });
      expect(await runner.cleanupLeftovers()).toEqual({ removed: [] });
      expect(records()).toEqual(["other-app.json"]);

      await saveRecord(dataDir, { id: "other-app", projectDir: dir, owner: gone, server });
      expect(await runner.cleanupLeftovers()).toEqual({ removed: [dir] });
      expect(pids().some(isRunning)).toBe(false);
      expect(records()).toEqual([]);
    } finally {
      try {
        stop();
      } catch {}
    }
  });
});
