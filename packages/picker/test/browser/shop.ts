import { execFile, spawn, type ChildProcess } from "node:child_process";
import { cp, mkdtemp, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

export const PORT = 45200;
const SAMPLE = fileURLToPath(new URL("../../../../examples/sample-shop", import.meta.url));

/** 샘플에 없는 상황(아이콘, 폼, 이동, 비활성)을 시험하는 화면. 임시 복사본에만 만든다 */
const LAB: Record<string, string> = {
  "app/lab/[slug]/page.tsx": `import Link from "next/link";
import { Lab } from "@/sections/lab";

export default function LabPage() {
  return (
    <main>
      <Lab />
      <Link id="move" href="/">이동</Link>
    </main>
  );
}
`,
  "src/sections/lab.tsx": `"use client";

import { memo, useState } from "react";
import { Button } from "@/ui/button";

const Fixed = memo(function Fixed({ label }: { label: string }) {
  return <button id="fixed">{label}</button>;
});

export function Lab() {
  const [count, setCount] = useState(0);
  return (
    <form id="form" onSubmit={() => setCount((value) => value + 100)}>
      <output id="count">{count}</output>
      <Button id="icon" onClick={() => setCount((value) => value + 1)}>
        <svg id="svg" width="24" height="24"><path id="path" d="M0 0h24v24H0z" /></svg>
        <span id="caption">담기</span>
      </Button>
      <button id="submit">보내기</button>
      <Button id="disabled" disabled>품절</Button>
      <Fixed label="고정" />
    </form>
  );
}
`,
};

export interface Shop {
  dir: string;
  url: string;
  pathMappings: { container: string; project: string }[];
  read(file: string): Promise<string>;
  write(file: string, content: string): Promise<void>;
  stop(): Promise<void>;
}

async function assertPortFree() {
  await new Promise<void>((done, fail) => {
    const probe = createServer();
    probe.once("error", () => fail(new Error(`포트 ${PORT}을 다른 프로그램이 쓰고 있습니다.`)));
    probe.listen(PORT, () => probe.close(() => done()));
  });
}

async function stopServer(server: ChildProcess) {
  if (server.exitCode !== null || server.signalCode !== null) return;
  const closed = new Promise((done) => server.once("close", done));
  const signal = (name: NodeJS.Signals) => {
    try {
      process.kill(-server.pid!, name);
    } catch {
      // 이미 끝났다
    }
  };
  signal("SIGTERM");
  const force = setTimeout(() => signal("SIGKILL"), 5000);
  await closed;
  clearTimeout(force);
}

export async function startShop(): Promise<Shop> {
  await assertPortFree();
  const dir = await realpath(await mkdtemp(join(tmpdir(), "fitting-room-picker-")));
  let server: ChildProcess | undefined;
  const stop = async () => {
    if (server) await stopServer(server);
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  try {
    await cp(SAMPLE, dir, {
      recursive: true,
      filter: (path) => !["node_modules", ".next"].includes(basename(path)),
    });
    for (const [file, content] of Object.entries(LAB)) {
      await mkdir(dirname(join(dir, file)), { recursive: true });
      await writeFile(join(dir, file), content);
    }
    await promisify(execFile)("npm", ["install", "--no-audit", "--no-fund", "--prefer-offline"], { cwd: dir });
    const url = `http://localhost:${PORT}`;
    let log = "";
    server = spawn(join(dir, "node_modules/.bin/next"), ["dev", "-p", String(PORT)], {
      cwd: dir,
      detached: true,
      env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1", NODE_ENV: "development" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    server.stdout!.on("data", (data) => (log += data));
    server.stderr!.on("data", (data) => (log += data));
    const deadline = Date.now() + 60_000;
    for (;;) {
      if (await fetch(url).then((response) => response.ok, () => false)) break;
      if (server.exitCode !== null || Date.now() > deadline) throw new Error(`샘플 서버가 뜨지 않았습니다.\n${log}`);
      await new Promise((done) => setTimeout(done, 200));
    }
    return {
      dir,
      url,
      pathMappings: ["app", "src"].map((name) => ({ container: `${dir}/${name}`, project: name })),
      read: (file) => readFile(join(dir, file), "utf8"),
      write: (file, content) => writeFile(join(dir, file), content),
      stop,
    };
  } catch (error) {
    await stop();
    throw error;
  }
}
