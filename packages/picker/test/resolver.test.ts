import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createResolver } from "../src/resolver";

let server: Server;
let other: Server;
let origin = "";
let otherOrigin = "";
let files: Record<string, string> = {};
let requests: string[] = [];
let otherRequests = 0;

const listen = async (target: Server) => {
  await new Promise<void>((done) => target.listen(0, "127.0.0.1", done));
  return `http://127.0.0.1:${(target.address() as AddressInfo).port}`;
};

// 생성 코드 1줄 1칸 → 원본 line줄 1칸
const mapFor = (line: number) => {
  const vlq = "ACEGIKMOQSUWY"[line - 1];
  const source = Array.from({ length: 9 }, () => "<button />").join("\n");
  return JSON.stringify({ version: 3, sources: ["file:///app/src/a.tsx"], sourcesContent: [source], names: [], mappings: `AA${vlq}A` });
};
const stackAt = (url: string) => `Error: react-stack-top-frame\n    at jsxDEV (${url}:9:9)\n    at A (${url}:1:1)`;

beforeEach(async () => {
  files = {};
  requests = [];
  otherRequests = 0;
  server = createServer((request, response) => {
    const path = request.url!;
    const body = files[path];
    const etag = body === undefined ? "" : `"${Buffer.from(body).toString("base64").slice(-40)}"`;
    const fresh = body !== undefined && request.headers["if-none-match"] === etag;
    requests.push(`${path} ${body === undefined ? 404 : fresh ? 304 : 200}`);
    response.writeHead(body === undefined ? 404 : fresh ? 304 : 200, { etag }).end(fresh ? undefined : body);
  });
  other = createServer((_request, response) => {
    otherRequests++;
    response.end(mapFor(1));
  });
  [origin, otherOrigin] = await Promise.all([listen(server), listen(other)]);
});
afterEach(() => {
  for (const target of [server, other]) {
    target.closeAllConnections();
    target.close();
  }
});

const create = () =>
  createResolver({ url: `${origin}/shop`, pathMappings: [{ container: "/app/src", project: "src" }], readChunkLines: async () => [] });
const found = (line: number) => [{ type: "found", location: { file: "src/a.tsx", line, column: 1 } }];

it("그대로면 다시 받지 않고, 코드가 바뀌면 소스맵을 새로 읽는다", async () => {
  files["/a.js"] = "jsx();\n//# sourceMappingURL=a.js.map";
  files["/a.js.map"] = mapFor(2);
  const resolve = create();
  const stack = stackAt(`${origin}/a.js`);
  expect(await resolve([stack])).toEqual(found(2));
  requests = [];
  expect(await resolve([stack])).toEqual(found(2));
  expect(requests.length).toBeGreaterThan(0);
  expect(requests.every((request) => request.endsWith("304"))).toBe(true);
  files["/a.js.map"] = mapFor(5);
  expect(await resolve([stack])).toEqual(found(5));
});

it("다른 origin의 스크립트와 소스맵은 요청하지 않는다", async () => {
  files["/a.js"] = `jsx();\n//# sourceMappingURL=${otherOrigin}/a.js.map`;
  const resolve = create();
  expect(await resolve([stackAt(`${origin}/a.js`), stackAt(`${otherOrigin}/b.js`)])).toEqual([{ type: "failed" }, { type: "failed" }]);
  expect(otherRequests).toBe(0);
});

it("파일을 받지 못하면 짐작하지 않고 실패로 둔다", async () => {
  expect(await create()([stackAt(`${origin}/missing.js`), ""])).toEqual([{ type: "failed" }, { type: "library" }]);
});
