import net from "node:net";
import { describe, expect, it } from "vitest";
import { childrenFirst, overlapping, parseCacheUsage } from "../src/cache";
import { childEnv, exec } from "../src/exec";
import { findFreePorts } from "../src/ports";
import { Redactor } from "../src/redact";
import { type Answer, choose, classify, findCandidates, type WebCandidate } from "../src/web";

describe("빌드 캐시", () => {
  it("목록을 읽어 자식부터 늘어놓는다", () => {
    const entries = parseCacheUsage(
      "ID:\t\ta\nMutable:\tfalse\n\nID:\t\tc\nParents:\tb, a\nDescription:\tRUN x: y\n\nID:\t\tb\nParent:\t\ta\n\nReclaimable:\t1GB\nTotal:\t\t1GB\n",
    );
    expect(entries.map((entry) => entry.id)).toEqual(["a", "c", "b"]);
    expect(childrenFirst(entries)).toEqual(["c", "b", "a"]);
  });

  it("도는 중이거나 겹친 빌드를 모두 찾는다", () => {
    const at = (seconds: number) => new Date(seconds * 1000).toISOString();
    const records = [
      { ref: "before", created_at: at(0), completed_at: at(50) },
      { ref: "overlap", created_at: at(90), completed_at: at(110) },
      { ref: "running", created_at: at(10) },
      { ref: "after", created_at: at(300), completed_at: at(310) },
    ];
    expect(overlapping(records, 100_000, 200_000).map((record) => record.ref)).toEqual(["overlap", "running"]);
  });
});

it("비밀값만 로그에서 가린다", () => {
  const redactor = new Redactor();
  redactor.addEnvFile("API_KEY='s3cr$et'\nexport DB_PASSWORD=hunter22\nNODE_ENV=development");
  redactor.addEntries({ SESSION_SECRET: "a$$bcd" });
  expect(redactor.apply("s3cr$et hunter22 a$bcd development")).toBe("*** *** *** development");
});

it("앱을 띄운 셸의 compose·git 설정을 넘기지 않는다", () => {
  const env = childEnv("/work", { COMPOSE_FILE: "x", GIT_DIR: "y", HOME: "/h", PWD: "/old", PATH: "/bin" });
  expect(env).toMatchObject({ HOME: "/h", PWD: "/work" });
  expect(env).not.toHaveProperty("COMPOSE_FILE");
  expect(env).not.toHaveProperty("GIT_DIR");
});

it("취소하면 명령이 띄운 자식까지 끝낸다", async () => {
  const abort = new AbortController();
  // 자식이 출력 파이프를 쥐고 있어 부모만 죽이면 30초 동안 끝나지 않는다
  const running = exec("sh", ["-c", "sleep 30 & echo $!; wait"], {
    signal: abort.signal,
    onLine: (_stream, line) => {
      childPid = Number(line);
      abort.abort();
    },
  });
  let childPid = 0;
  const startedAt = Date.now();
  await expect(running).rejects.toThrow("취소");
  expect(Date.now() - startedAt).toBeLessThan(5_000);
  // 끝난 프로세스도 운영체제가 치울 때까지는 잠깐 남아 있다
  const isGone = () => {
    try {
      process.kill(childPid, 0);
      return false;
    } catch {
      return true;
    }
  };
  await expect.poll(isGone, { timeout: 5_000 }).toBe(true);
});

it("이미 쓰는 포트는 고르지 않는다", async () => {
  const server = net.createServer().listen(44990, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    expect(await findFreePorts(1, { from: 44990, to: 44991 })).toEqual([44991]);
    await expect(findFreePorts(2, { from: 44990, to: 44991 })).rejects.toThrow(/빈 포트/);
  } finally {
    server.close();
  }
});

describe("웹 서비스 찾기", () => {
  const web: WebCandidate = { service: "web", url: "w", rank: 7 };
  const admin: WebCandidate = { service: "adminer", url: "a", rank: 0 };
  const pick = (answers: [WebCandidate, Answer][], since = 0, last = false) => choose([web, admin], new Map(answers), since, last);

  it("직접 빌드하고 소스를 연결한 서비스를 먼저 본다", () => {
    const candidates = findCandidates({
      adminer: { image: "adminer", ports: [{ target: 8080, published: "44001" }] },
      web: { build: {}, ports: [{ target: 3000, published: "44000" }, { target: 9, published: "44002", protocol: "udp" }] },
    });
    expect(candidates.map((candidate) => candidate.url)).toEqual(["http://localhost:44000", "http://localhost:44001"]);
  });

  it("응답을 구분한다", () => {
    expect(classify(200, "application/json", "{}")).toBe("not-html");
    expect(classify(404, "text/html", "Cannot GET /")).toBe("html-error");
    expect(classify(200, "text/html; charset=utf-8", "<p>")).toBe("html");
    expect(classify(200, "text/html", '<script src="/_next/a.js">')).toBe("app");
  });

  it("관리 도구가 먼저 떠도 준비 중인 화면을 기다린다", () => {
    expect(pick([[admin, "html"]])).toBeNull();
    expect(pick([[admin, "html"], [web, "app"]])).toBe(web);
    expect(pick([[admin, "html"], [web, "not-html"]])).toBe(admin);
    expect(pick([[admin, "html"]], 20_000)).toBe(admin);
  });

  it("API의 404 화면은 끝까지 고르지 않는다", () => {
    expect(pick([[web, "html-error"]], 0, true)).toBeNull();
    expect(pick([[web, "app-error"]])).toBeNull();
    expect(pick([[web, "app-error"]], 0, true)).toBe(web);
  });
});
