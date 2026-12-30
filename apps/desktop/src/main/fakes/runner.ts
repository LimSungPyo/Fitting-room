import { appendFileSync, existsSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import type { RunnerEvent, Session, SessionPhase } from "@fitting-room/contract";
import type { FittingRunner } from "@fitting-room/runner";
import { createFakeProject, renderPage } from "./project";

const FIRST_PORT = 46_000;
const LAST_PORT = 46_999;
const COMPOSE_FILES = ["compose.yaml", "compose.yml", "docker-compose.yaml", "docker-compose.yml"];

const stepMs = () => Number(process.env["FITTING_ROOM_FAKE_STEP_MS"] ?? 700);

/** 실제 Next 화면으로 하는 시험은 미리 띄운 서버의 정보를 여기에 넣는다. */
function externalSession(): Pick<Session, "projectDir" | "url" | "pathMappings"> | null {
  const json = process.env["FITTING_ROOM_FAKE_SESSION"];
  return json ? (JSON.parse(json) as Pick<Session, "projectDir" | "url" | "pathMappings">) : null;
}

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
  const sessions = new Map<string, { server: Server; projectDir: string }>();

  const runner: FittingRunner = {
    async open(dir, onEvent, signal) {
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

      await step("checking", "Git 저장소와 Compose 파일을 찾고 있습니다", [log(`$ 폴더 확인: ${dir}`)]);
      if (!COMPOSE_FILES.some((name) => existsSync(join(dir, name)))) {
        onEvent(log("Compose 파일 없음", "stderr"));
        throw new Error(
          "이 폴더에 Docker Compose 파일이 없습니다. docker-compose.yml이 있는 프로젝트 폴더를 열어 주세요.",
        );
      }
      await step("creating-worktree", "원본을 건드리지 않게 작업용 사본을 만듭니다", [
        log("$ git worktree add --detach"),
        log("Preparing worktree (detached HEAD 4c1f0aa)"),
      ]);
      await step("building", "이미지를 만들고 있습니다", [
        log("#1 [internal] load build definition from Dockerfile"),
        log("#5 [2/4] COPY package.json ./"),
        log("#6 [3/4] RUN npm install"),
        log("npm warn deprecated inflight@1.0.6", "stderr"),
        log("#6 DONE 0.4s"),
      ]);
      let projectDir = "";
      const server = createServer((request, response) => {
        response.writeHead(request.url === "/" ? 200 : 404, { "content-type": "text/html; charset=utf-8" });
        response.end(request.url === "/" ? renderPage(projectDir) : "");
      });
      await step("starting", "화면이 응답하기를 기다립니다", [log("web-1  | ▲ Next.js"), log("web-1  | ✓ Ready in 812ms")]);
      projectDir = createFakeProject();
      const port = await listen(server);
      const id = `fake-${port}`;
      sessions.set(id, { server, projectDir });
      onEvent({ type: "phase", phase: "ready" });
      return {
        id,
        originalDir: dir,
        projectDir,
        url: `http://localhost:${port}`,
        pathMappings: [{ container: "/app", project: "." }],
        originalHasUncommittedChanges: process.env["FITTING_ROOM_FAKE_DIRTY"] === "1",
        ...externalSession(),
      };
    },

    async close(sessionId) {
      const session = sessions.get(sessionId);
      if (!session) return;
      record("close:start");
      if (process.env["FITTING_ROOM_FAKE_CLOSE_FAILS"] === "1") throw new Error("Docker가 응답하지 않습니다.");
      await wait(stepMs());
      session.server.closeAllConnections();
      await new Promise((resolve) => session.server.close(resolve));
      rmSync(session.projectDir, { recursive: true, force: true });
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
