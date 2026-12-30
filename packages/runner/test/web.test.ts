import { expect, it } from "vitest";
import { Redactor } from "../src/redact";
import { type ContainerInfo, containerFrontends } from "../src/running";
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

it("소스를 연결한 컨테이너만 고르고 안쪽 경로를 맞춘다", () => {
  const bind = (Source: string, Destination: string) => ({ Type: "bind", Source, Destination });
  const container = (mounts: ContainerInfo["mounts"], workingDir = "/app"): ContainerInfo => ({
    workingDir, mounts, ports: { "3000/tcp": [{ HostPort: "8080" }, { HostPort: "8080" }], "9/udp": [{ HostPort: "9" }], "1/tcp": null },
  });
  const find = (item: ContainerInfo) => containerFrontends([item], "/repo/apps/web");
  const url = "http://localhost:8080/";
  expect(find(container([bind("/host_mnt/repo/apps/web", "/app")]))).toEqual([{ url, pathMappings: [{ container: "/app", project: "." }] }]);
  expect(find(container([bind("/repo/apps/web/src", "/app/src"), bind("/repo/apps/web/public", "/app/public")]))).toMatchObject([
    { pathMappings: [{ container: "/app/src", project: "src" }, { container: "/app/public", project: "public" }] },
  ]);
  expect(find(container([bind("/repo", "/w")], "/w/apps/web"))).toEqual([{ url, pathMappings: [{ container: "/w/apps/web", project: "." }] }]);
  expect(find(container([bind("/repo", "/w")], "/w/apps/admin"))).toEqual([]);
  expect(find(container([bind("/repo/apps/web/data", "/data")]))).toEqual([]);
  expect(find(container([bind("/repo/apps/web2", "/app")]))).toEqual([]);
  expect(find(container([{ ...bind("/repo/apps/web", "/app"), Type: "volume" }]))).toEqual([]);
});
