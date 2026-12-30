import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { imageNames } from "../../src/images";
import { createRunner } from "../../src/index";
import { createRepository, git, temporaryDir, write } from "../helpers";
import { PORTS } from "./port-range";
import { docker, expectSessionGone, imagesOf, labelled, recorder, removeImages, volumesInUse } from "./support";

const suffix = randomBytes(4).toString("hex");
const NAMED = `fr-test-named-${suffix}`;
const EXTERNAL = `fr-test-external-${suffix}`;
const IMAGE = "node:24-alpine";
const SECRET = `secret-${suffix}`;

const SERVER = `
const fs = require("node:fs");
fs.writeFileSync("/named/session", "x");
fs.writeFileSync("/external/session", "x");
console.log("token is " + process.env.API_TOKEN);
require("node:http").createServer((_, response) => {
  response.setHeader("content-type", "text/html");
  response.end("<h1>" + fs.readdirSync("/named") + "|" + fs.readdirSync("/external") + "|" + fs.readFileSync("/app/version.txt") + "</h1>");
}).listen(3000);
`;
const COMPOSE = `
name: original-${suffix}
services:
  web:
    build: .
    image: fr-test-original-${suffix}
    container_name: fr-test-${suffix}
    init: true
    env_file: [{ path: ./optional.env, required: false }, ./needed.env]
    ports: ["3000:3000"]
    volumes: ["named:/named", "outer:/external", "/anonymous", "nm_web:/app/node_modules", "./server.js:/app/server.js"]
  worker:
    build: .
    image: fr-test-original-${suffix}
    init: true
    command: ["sleep", "600"]
    volumes: ["nm_worker:/app/node_modules"]
volumes:
  named: { name: ${NAMED} }
  outer: { name: ${EXTERNAL}, external: true }
  nm_web:
  nm_worker:
`;
const files = {
  "compose.yaml": COMPOSE,
  "server.js": SERVER,
  "version.txt": "v1",
  ".gitignore": "*.env\n",
  // 이미지가 스스로 선언한 익명 볼륨도 지워지는지 본다
  Dockerfile: `FROM ${IMAGE}\nWORKDIR /app\nCOPY . .\nRUN mkdir node_modules && echo 1 > node_modules/a\nVOLUME /declared\nCMD ["node", "server.js"]\n`,
};

const root = createRepository("volumes", files);
write(root, { "needed.env": `API_TOKEN=${SECRET}\n`, "optional.env": "OPTIONAL=1\n" });
const { repository } = imageNames(root);
const dataDir = temporaryDir("volumes-data");
const runner = createRunner({ dataDir, portRange: PORTS });
const inVolume = (volume: string) => docker("run", "--rm", "--volume", `${volume}:/v:ro`, IMAGE, "sh", "-c", "ls /v; cat /v/keep").split("\n");

beforeAll(() => {
  for (const volume of [NAMED, EXTERNAL]) {
    docker("volume", "create", volume);
    docker("run", "--rm", "--volume", `${volume}:/v`, IMAGE, "sh", "-c", "echo original > /v/keep");
  }
});

afterAll(async () => {
  await runner.closeAll();
  removeImages(repository);
  docker("volume", "rm", NAMED, EXTERNAL);
  for (const dir of [root, dataDir]) rmSync(dir, { recursive: true, force: true });
});

it("이름을 명시한 볼륨과 external 볼륨은 쓰지도 지우지도 않는다", async () => {
  const { onEvent, log } = recorder();
  const session = await runner.open(root, onEvent);
  expect(await (await fetch(session.url)).text()).toBe("<h1>session|session|v1</h1>");
  expect(session.originalHasUncommittedChanges).toBe(false);
  expect(existsSync(path.join(session.projectDir, "optional.env"))).toBe(true);

  // named, outer, 익명 1개, 합친 node_modules 1개
  expect(labelled("volume", session.id)).toHaveLength(4);
  expect(docker("ps", "--filter", `label=dev.fitting-room.session=${session.id}`, "--format", "{{.Ports}}")).toContain("127.0.0.1:");
  expect(docker("ps", "--filter", `label=dev.fitting-room.session=${session.id}`, "--format", "{{.Ports}}")).not.toContain("0.0.0.0");
  // 위의 4개에 컨테이너마다 이미지가 선언한 익명 볼륨이 하나씩 더 있다
  const volumes = volumesInUse(session.id);
  expect(volumes).toHaveLength(6);
  expect(volumes).not.toContain(NAMED);
  expect(volumes).not.toContain(EXTERNAL);
  await expect.poll(log).toContain("token is ***");
  expect(log()).not.toContain(SECRET);

  await runner.close(session.id);
  expectSessionGone(session.id, volumes);
  for (const volume of [NAMED, EXTERNAL]) expect(inVolume(volume)).toEqual(["keep", "original"]);
  expect(readFileSync(path.join(root, "needed.env"), "utf8")).toContain(SECRET);
});

it("새로 빌드하면 옛 이미지를 지워 프로젝트당 하나만 남긴다", async () => {
  const [old] = imagesOf(repository);
  write(root, { "version.txt": "v2" });
  git(root, "commit", "--quiet", "--all", "--message", "둘째");
  write(root, { "version.txt": "v3" });
  const session = await runner.open(root, () => {});
  expect(await (await fetch(session.url)).text()).toContain("|v2<");
  expect(session.originalHasUncommittedChanges).toBe(true);
  const volumes = volumesInUse(session.id);
  await runner.close(session.id);
  const images = imagesOf(repository);
  expect(images).toHaveLength(1);
  expect(images[0]).not.toBe(old);
  expect(() => docker("image", "inspect", old!.split(" ")[1]!)).toThrow();
  expectSessionGone(session.id, volumes);
});

it("서비스가 바로 꺼지면 이유를 알리고 정리한다", async () => {
  write(root, { "server.js": "process.exit(1)" });
  git(root, "commit", "--quiet", "--all", "--message", "셋째");
  const { onEvent, phases } = recorder();
  let id = "";
  let volumes: string[] = [];
  const opening = runner.open(root, (event) => {
    onEvent(event);
    if (event.type === "phase" && event.phase === "starting") id = readdirSync(path.join(dataDir, "sessions"))[0]!;
    // 로그는 컨테이너가 만들어진 뒤에 오므로 그때 볼륨 이름을 적어 둔다
    if (event.type === "log" && id && volumes.length < 6) volumes = volumesInUse(id);
  });
  await expect(opening).rejects.toThrow("꺼졌습니다");
  expect(phases().at(-1)).toBe("failed");
  expect(volumes).toHaveLength(6);
  expectSessionGone(id, volumes);
  for (const volume of [NAMED, EXTERNAL]) expect(inVolume(volume)).toEqual(["keep", "original"]);
});
