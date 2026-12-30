import type { Session } from "@fitting-room/contract";
import path from "node:path";
import { portsServedFrom, query } from "./processes";
import { ask } from "./web";

export interface RunningFrontend {
  url: string;
  pathMappings: Session["pathMappings"];
}

export interface ContainerInfo {
  workingDir: string;
  mounts: { Type: string; Source: string; Destination: string }[];
  ports: Record<string, { HostPort: string }[] | null>;
}

/** 이 프로젝트의 소스를 연결해 둔 컨테이너인지 보고, 컨테이너 안의 경로를 프로젝트 경로에 맞춘다 */
export function containerFrontends(containers: ContainerInfo[], projectDir: string): RunningFrontend[] {
  return containers.flatMap(({ workingDir, mounts, ports }) => {
    const pathMappings = mounts.flatMap(({ Type, Source, Destination }) => {
      if (Type !== "bind") return [];
      // Docker Desktop은 호스트 경로 앞에 /host_mnt를 붙여 알려 주기도 한다
      const inside = path.relative(projectDir, Source.replace(/^\/host_mnt(?=\/)/, ""));
      if (!inside.startsWith("..")) return [{ container: Destination, project: inside || "." }];
      if (!/^(\.\.\/?)+$/.test(inside)) return [];
      // 저장소 전체를 연결했으면 여러 앱이 같은 모양이라, 이 폴더에서 도는 것만 고른다
      const container = path.posix.join(Destination, path.relative(path.resolve(projectDir, inside), projectDir));
      return container === workingDir ? [{ container, project: "." }] : [];
    });
    if (!pathMappings.some(({ project }) => /^(\.|(src|app|pages)(\/.*)?)$/.test(project))) return [];
    const published = new Set(Object.entries(ports).flatMap(([name, hosts]) => (name.endsWith("/tcp") ? (hosts ?? []) : []).map((host) => host.HostPort)));
    return [...published].map((port) => ({ url: `http://localhost:${port}/`, pathMappings }));
  });
}

async function readContainers(env: NodeJS.ProcessEnv): Promise<ContainerInfo[]> {
  const options = { env, timeoutMs: 3_000 };
  const ids = (await query("docker", ["ps", "--quiet", "--no-trunc"], options)).split("\n").filter((id) => /^[0-9a-f]{64}$/.test(id));
  if (ids.length === 0) return [];
  // 환경 변수에는 비밀값이 있으므로 필요한 것만 읽는다
  const format = '{"workingDir":{{json .Config.WorkingDir}},"mounts":{{json .Mounts}},"ports":{{json .NetworkSettings.Ports}}}';
  const output = await query("docker", ["inspect", "--format", format, ...ids], options);
  return output.split("\n").flatMap((line) => {
    try {
      const info = JSON.parse(line) as ContainerInfo;
      return [{ ...info, mounts: info.mounts ?? [], ports: info.ports ?? {} }];
    } catch {
      return [];
    }
  });
}

/** 사용자가 이미 띄워 둔 이 프로젝트의 개발 서버. 없으면 null */
export async function findRunning(projectDir: string, env: NodeJS.ProcessEnv, signal: AbortSignal): Promise<RunningFrontend | null> {
  const [ports, containers] = await Promise.all([portsServedFrom(projectDir), readContainers(env)]);
  const candidates: RunningFrontend[] = [
    ...ports.map((port) => ({ url: `http://localhost:${port}/`, pathMappings: [{ container: projectDir, project: "." }] })),
    ...containerFrontends(containers, projectDir),
  ];
  const answers = await Promise.all(candidates.map(({ url }) => ask(url, signal, 30_000)));
  signal.throwIfAborted();
  return candidates.find((_, index) => answers[index] === "app") ?? candidates.find((_, index) => answers[index] === "app-error") ?? null;
}
