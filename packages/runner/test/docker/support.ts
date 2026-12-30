import type { RunnerEvent } from "@fitting-room/contract";
import { execFileSync } from "node:child_process";
import { expect } from "vitest";
import { SESSION_LABEL } from "../../src/transform";

export const docker = (...args: string[]) =>
  execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

const list = (...args: string[]) => docker(...args).split("\n").filter(Boolean).sort();

/** 세션 컨테이너가 쓰는 볼륨 이름. 익명 볼륨에는 라벨이 없으므로 실행 중에 적어 두어야 한다 */
export function volumesInUse(id: string): string[] {
  const containers = labelled("container", id);
  if (containers.length === 0) return [];
  const mounts = docker("container", "inspect", "--format", '{{range .Mounts}}{{if eq .Type "volume"}}{{println .Name}}{{end}}{{end}}', ...containers);
  return [...new Set(mounts.split("\n").filter(Boolean))];
}

/**
 * 같은 컴퓨터에서 다른 작업도 Docker를 쓰므로 전체 목록 대신 이 세션의 것만 본다.
 * 라벨, compose 프로젝트 이름, 자원 이름, 적어 둔 볼륨 이름 어느 쪽으로 찾아도 없어야 한다.
 */
export function expectSessionGone(id: string, volumes: string[] = []): void {
  const project = `fitting-room-${id}`;
  for (const kind of ["container", "volume", "network"] as const) {
    const all = kind === "container" ? ["--all"] : [];
    const found = [`label=${SESSION_LABEL}=${id}`, `label=com.docker.compose.project=${project}`, `name=${project}`].flatMap(
      (filter) => list(kind, "ls", ...all, "--quiet", "--filter", filter),
    );
    expect(found, `${kind}가 남았다`).toEqual([]);
  }
  const existing = new Set(list("volume", "ls", "--quiet"));
  expect(volumes.filter((volume) => existing.has(volume)), "세션이 쓰던 볼륨이 남았다").toEqual([]);
}

export const cacheIds = () => list("buildx", "du", "--verbose").filter((line) => line.startsWith("ID:")).map((line) => line.slice(3).trim());

export const labelled = (kind: "container" | "volume" | "network", id: string) =>
  list(kind, "ls", ...(kind === "container" ? ["--all"] : []), "--quiet", "--filter", `label=${SESSION_LABEL}=${id}`);

export const imagesOf = (repository: string) =>
  list("image", "ls", "--no-trunc", "--format", "{{.Repository}}:{{.Tag}} {{.ID}}", repository);

export function removeImages(repository: string): void {
  for (const image of imagesOf(repository)) docker("image", "rm", "--force", image.split(" ")[1]!);
}

export function recorder() {
  const events: RunnerEvent[] = [];
  return {
    onEvent: (event: RunnerEvent) => void events.push(event),
    phases: () => events.flatMap((event) => (event.type === "phase" ? [event.phase] : [])),
    log: () => events.flatMap((event) => (event.type === "log" ? [event.line] : [])).join("\n"),
  };
}
