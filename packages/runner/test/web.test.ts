import { expect, it } from "vitest";
import { Redactor } from "../src/redact";
import { type ContainerInfo, containerCandidates, judge } from "../src/running";
import { type Answer, choose, classify, urlsIn } from "../src/web";

it("응답을 구분한다", () => {
  expect(classify(200, "application/json", "{}")).toBe("not-html");
  expect(classify(404, "text/html", "Cannot GET /")).toBe("html-error");
  expect(classify(200, "text/html; charset=utf-8", "<p>")).toBe("html");
  expect(classify(200, "text/html", '<script src="/_next/a.js">')).toBe("app");
  expect(classify(500, "text/html", '<script src="/@vite/client">')).toBe("app-error");
});

it("개발 화면을 먼저 고르고, 오류 화면은 잠시 기다린 뒤에 고른다", () => {
  const answers = (...entries: [string, Answer][]) => new Map(entries);
  expect(choose(answers(["api", "html"], ["web", "app"]), 0)).toBe("web");
  expect(choose(answers(["web", "app-error"]), 0)).toBeNull();
  expect(choose(answers(["api", "html"], ["web", "app-error"]), 20_000)).toBe("web");
  expect(choose(answers(["api", "html-error"]), Infinity)).toBeNull();
});

it("로그의 주소를 localhost로 맞추고 바깥 주소는 버린다", () => {
  expect(urlsIn("  ➜  Local:   http://127.0.0.1:5173/shop/")).toEqual(["http://localhost:5173/shop/"]);
  expect(urlsIn("http://0.0.0.0:3000, https://localhost:3001 http://192.168.0.4:3000/")).toEqual([
    "http://localhost:3000/",
    "https://localhost:3001/",
  ]);
});

it(".env의 비밀값만 로그에서 가린다", () => {
  const redactor = new Redactor();
  redactor.addEnvFile("API_KEY='s3cr$et'\nexport DB_PASSWORD=hunter22\nNODE_ENV=development");
  expect(redactor.apply("s3cr$et hunter22 development")).toBe("*** *** development");
});

const bind = (Source: string, Destination: string) => ({ Type: "bind", Source, Destination });
const container = (mounts: ContainerInfo["mounts"], workingDir = "/app"): ContainerInfo => ({
  id: "1", name: "web", workingDir, mounts,
  ports: { "3000/tcp": [{ HostPort: "8080" }, { HostPort: "8080" }], "9/udp": [{ HostPort: "9" }], "1/tcp": null },
});
const find = (item: ContainerInfo, folders: string[] = []) => containerCandidates([item], "/repo/apps/web", async () => folders);
const url = "http://localhost:8080/";

it("소스를 연결한 컨테이너만 고르고 안쪽 경로를 맞춘다", async () => {
  expect(await find(container([bind("/host_mnt/repo/apps/web", "/app")]))).toEqual([{ url, sure: true, pathMappings: [{ container: "/app", project: "." }] }]);
  expect(await find(container([bind("/repo/apps/web/src", "/app/src"), bind("/repo/apps/web/public", "/app/public")]))).toMatchObject([
    { pathMappings: [{ container: "/app/src", project: "src" }, { container: "/app/public", project: "public" }] },
  ]);
  expect(await find(container([bind("/repo/apps/web/data", "/data")]))).toEqual([]);
  expect(await find(container([bind("/repo/apps/web2", "/app")]))).toEqual([]);
  expect(await find(container([{ ...bind("/repo/apps/web", "/app"), Type: "volume" }]))).toEqual([]);
});

it("저장소 전체를 연결한 컨테이너는 안에서 도는 폴더로 어느 앱인지 가린다", async () => {
  const whole = container([bind("/repo", "/app")]);
  const mapped = { url, pathMappings: [{ container: "/app/apps/web", project: "." }] };
  // 맨 위 폴더에서 pnpm --filter로 띄운 경우
  expect(await find(whole, ["/", "/app", "/app/apps/web"])).toEqual([{ ...mapped, sure: true }]);
  expect(await find(whole, ["/", "/app", "/app/apps/server"])).toEqual([]);
  expect(await find(whole, ["/", "/app"])).toEqual([{ ...mapped, sure: false }]);
  // 안을 볼 수 없으면 컨테이너의 작업 폴더로 가린다
  expect(await find(container([bind("/repo", "/app")], "/app/apps/web"))).toEqual([{ ...mapped, sure: true }]);
  expect(await find(container([bind("/repo", "/app")], "/app/apps/admin"))).toEqual([]);
});

it("이름이 비슷한 폴더를 같은 앱으로 보지 않는다", () => {
  expect(judge(["/repo/apps/web2"], "/repo", "/repo/apps/web")).toBeNull();
  expect(judge(["/repo/apps/web/.next"], "/repo", "/repo/apps/web")).toBe("sure");
});
