import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import os from "node:os";
import path from "node:path";
import type { OpenOptions, RunnerEvent, RunnerQuestion } from "@fitting-room/contract";
import { afterEach } from "vitest";

const created: string[] = [];
afterEach(() => created.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

export function temporaryDir(): string {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "fitting-room-runner-")));
  created.push(dir);
  return dir;
}

export function write(root: string, files: Record<string, string | object>): void {
  for (const [name, value] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), typeof value === "string" ? value : JSON.stringify(value));
  }
}

export const freePort = () =>
  new Promise<number>((resolve) => {
    const server = createServer().listen(0, () => {
      const { port } = server.address() as { port: number };
      server.close(() => resolve(port));
    });
  });

/** 진짜 Next처럼 답하는 작은 서버. 패키지 매니저 → 셸 → 이 서버 → 자식으로 여러 단계가 된다 */
export const DEV_SERVER = `
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { writeFileSync } from "node:fs";
const port = Number(process.argv[2]);
const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"]);
writeFileSync("pids.json", JSON.stringify([process.pid, child.pid]));
createServer((request, response) => {
  if (request.url === "/__nextjs_original-stack-frames") {
    response.writeHead(process.argv[3] === "production" ? 404 : 200).end("[]");
    return;
  }
  response.writeHead(200, { "content-type": "text/html" }).end('<script src="/_next/a.js"></script>' + (process.env.PORT ?? ""));
}).listen(port, () => {
  console.log("백엔드 http://localhost:1/ 토큰 s3cret-value");
  console.log("- Local: http://localhost:" + port);
});
`;

export function frontend(port: number, extra: Record<string, unknown> = {}): Record<string, string | object> {
  return {
    "package.json": { scripts: { dev: `node next dev ${port}` }, dependencies: { next: "16", react: "19" }, ...extra },
    "package-lock.json": {},
    ".env.local": "API_TOKEN=s3cret-value",
    // "node next dev 포트"로 실행되게 이름을 맞춘다
    "next/package.json": { type: "module" },
    "next/index.js": DEV_SERVER.replace("process.argv[2]", "process.argv[3]").replace('process.argv[3] === "production"', 'process.argv[4] === "production"'),
    "node_modules/next/package.json": {},
  };
}

export function recorder(answer: (question: RunnerQuestion) => string | null = () => null) {
  const events: RunnerEvent[] = [];
  const questions: RunnerQuestion[] = [];
  const options: OpenOptions = {
    onEvent: (event) => events.push(event),
    ask: async (question) => {
      questions.push(question);
      return answer(question);
    },
  };
  return {
    events,
    questions,
    options,
    phases: () => events.flatMap((event) => (event.type === "phase" ? [event.phase] : [])),
    logs: () => events.flatMap((event) => (event.type === "log" ? [event.line] : [])).join("\n"),
  };
}

export function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
