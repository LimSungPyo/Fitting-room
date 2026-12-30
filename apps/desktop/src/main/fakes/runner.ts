import { appendFileSync, existsSync } from "node:fs";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { basename, join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import type { RunnerEvent, SessionPhase } from "@fitting-room/contract";
import type { FittingRunner } from "@fitting-room/runner";
import { fillFakeProject, renderPage } from "./project";

const FIRST_PORT = 46_000;
const LAST_PORT = 46_999;

const stepMs = () => Number(process.env["FITTING_ROOM_FAKE_STEP_MS"] ?? 700);

/** E2E가 앱이 꺼진 뒤에도 호출 순서를 확인할 수 있게 파일에 남긴다. */
function record(event: string): void {
  const file = process.env["FITTING_ROOM_FAKE_EVENTS"];
  if (file) appendFileSync(file, `${event}\n`);
}

async function listen(server: Server): Promise<number> {
  const count = LAST_PORT - FIRST_PORT + 1;
  const start = Math.floor(Math.random() * count);
  for (let offset = 0; offset < count; offset += 1) {
    const port = FIRST_PORT + ((start + offset) % count);
    const ok = await new Promise<boolean>((resolve) => {
      const fail = () => resolve(false);
      server.once("error", fail);
      server.listen(port, "127.0.0.1", () => {
        server.off("error", fail);
        resolve(true);
      });
    });
    if (ok) return port;
  }
  throw new Error("비어 있는 포트를 찾지 못했습니다.");
}

export function createFakeRunner(): FittingRunner {
  const sessions = new Map<string, { server: Server }>();

  const runner: FittingRunner = {
    async open(dir, { onEvent, ask, signal }) {
      record("open");
      const pause = async (ms: number) => {
        await wait(ms, undefined, { signal }).catch(async (error: unknown) => {
          // 실제 runner처럼 만든 것을 다 지운 뒤에 거절한다.
          await wait(stepMs());
          record("open:aborted");
          throw error;
        });
      };
      const step = async (phase: SessionPhase, message: string, lines: RunnerEvent[] = []) => {
        onEvent({ type: "phase", phase, message });
        for (const line of lines) {
          onEvent(line);
          await pause(stepMs() / (lines.length + 1));
        }
        await pause(stepMs() / (lines.length + 1));
      };
      const log = (line: string, stream: "stdout" | "stderr" = "stdout"): RunnerEvent => ({ type: "log", stream, line });

      await step("checking", "프론트엔드를 찾고 있습니다", [log(`$ 폴더 확인: ${dir}`)]);
      let projectDir = dir;
      if (existsSync(join(dir, "apps"))) {
        const options = ["admin", "web"].map((name) => ({ dir: join(dir, "apps", name), path: `apps/${name}`, framework: "Next.js" }));
        const answer = await ask({ type: "frontend", options });
        signal?.throwIfAborted();
        projectDir = options.find((option) => option.dir === answer)!.dir;
      } else if (!existsSync(join(dir, "package.json"))) {
        onEvent(log("package.json 없음", "stderr"));
        throw new Error("이 폴더에서 React 프론트엔드를 찾지 못했습니다.");
      }
      await step("installing", "필요한 패키지가 있는지 확인합니다");
      if (basename(dir).startsWith("not-installed")) {
        const answer = await ask({ type: "install", command: "npm install", dir });
        if (answer === null) {
          record("open:aborted");
          throw new DOMException("취소했습니다.", "AbortError");
        }
        await step("installing", "패키지를 설치하고 있습니다", [
          log("$ npm install"),
          log("npm warn deprecated inflight@1.0.6", "stderr"),
        ]);
      }
      const server = createServer((request, response) => {
        response.writeHead(request.url === "/" ? 200 : 404, { "content-type": "text/html; charset=utf-8" });
        response.end(request.url === "/" ? renderPage(projectDir) : "");
      });
      await step("starting", "개발 서버가 화면을 띄우기를 기다립니다", [log("▲ Next.js"), log("✓ Ready in 812ms")]);
      fillFakeProject(projectDir);
      const port = await listen(server);
      const id = `fake-${port}`;
      sessions.set(id, { server });
      onEvent({ type: "phase", phase: "ready" });
      return {
        id,
        projectDir,
        url: `http://localhost:${port}`,
        pathMappings: [{ container: projectDir, project: "." }],
        attached: false,
        notice: process.env["FITTING_ROOM_FAKE_NOTICE"] ?? null,
      };
    },

    async close(sessionId) {
      const session = sessions.get(sessionId);
      if (!session) return;
      record("close:start");
      if (process.env["FITTING_ROOM_FAKE_CLOSE_FAILS"] === "1") throw new Error("개발 서버를 끄지 못했습니다.");
      await wait(stepMs());
      session.server.closeAllConnections();
      await new Promise((resolve) => session.server.close(resolve));
      sessions.delete(sessionId);
      record("close:done");
    },

    async cleanupLeftovers() {
      record("cleanupLeftovers");
      return { removed: [] };
    },

    async closeAll() {
      await Promise.all([...sessions.keys()].map((id) => runner.close(id)));
    },
  };
  return runner;
}
