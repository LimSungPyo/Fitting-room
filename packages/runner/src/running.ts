import type { Session } from "@fitting-room/contract";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { query, servingFolders } from "./processes";
import { foldersUp } from "./project";
import { type Answer, ask } from "./web";

export interface ContainerInfo {
  id: string;
  name: string;
  workingDir: string;
  mounts: { Type: string; Source: string; Destination: string }[];
  ports: Record<string, { HostPort: string }[] | null>;
}

interface Candidate {
  url: string;
  pathMappings: Session["pathMappings"];
  /** 이 폴더에서 도는 것이 확실하면 true. 저장소 맨 위에서 돌아 어느 앱인지 모르면 false */
  sure: boolean;
}

export interface Running {
  frontend: Candidate | null;
  /** 이 포트 때문에 새 개발 서버를 띄우지 못했을 때 사용자에게 알릴 이유 */
  explain(port: string): string;
}

const isBelow = (parent: string, child: string) => child === parent || child.startsWith(parent === "/" ? "/" : `${parent}/`);

/** 프로세스들이 도는 폴더를 보고 이 프로젝트의 것인지 가린다. 다른 앱의 폴더에서 돌면 null */
export function judge(folders: string[], root: string, project: string): "sure" | "maybe" | null {
  if (folders.some((folder) => isBelow(project, folder))) return "sure";
  const elsewhere = folders.some((folder) => isBelow(root, folder) && !isBelow(folder, project) && !folder.includes("/node_modules"));
  return elsewhere ? null : "maybe";
}

const publishedPorts = ({ ports }: ContainerInfo) => [
  ...new Set(Object.entries(ports).flatMap(([name, hosts]) => (name.endsWith("/tcp") ? (hosts ?? []) : []).map((host) => host.HostPort))),
];

/** 이 프로젝트의 소스를 연결해 둔 컨테이너인지 보고, 컨테이너 안의 경로를 프로젝트 경로에 맞춘다 */
export async function containerCandidates(
  containers: ContainerInfo[],
  projectDir: string,
  foldersIn: (container: ContainerInfo) => Promise<string[]>,
): Promise<Candidate[]> {
  const found = await Promise.all(
    containers.map(async (container): Promise<Candidate[]> => {
      const ports = publishedPorts(container);
      if (ports.length === 0) return [];
      const inner: Candidate["pathMappings"] = [];
      let whole: { root: string; project: string } | null = null;
      for (const { Type, Source, Destination } of container.mounts) {
        if (Type !== "bind") continue;
        // Docker Desktop은 호스트 경로 앞에 /host_mnt를 붙여 알려 주기도 한다
        const source = Source.replace(/^\/host_mnt(?=\/)/, "");
        const inside = path.relative(projectDir, source);
        if (!inside.startsWith("..")) inner.push({ container: Destination, project: inside || "." });
        else if (isBelow(source, projectDir)) whole = { root: Destination, project: path.posix.join(Destination, path.relative(source, projectDir)) };
      }
      const make = (pathMappings: Candidate["pathMappings"], sure: boolean) => ports.map((port) => ({ url: `http://localhost:${port}/`, pathMappings, sure }));
      if (inner.some(({ project }) => /^(\.|(src|app|pages)(\/.*)?)$/.test(project))) return make(inner, true);
      if (!whole) return [];
      // 저장소 전체를 연결한 컨테이너는 설정이 모두 같아서, 안에서 실제로 도는 폴더를 봐야 어느 앱인지 안다
      const folders = await foldersIn(container);
      const verdict = judge(folders.length > 0 ? folders : [container.workingDir], whole.root, whole.project);
      return verdict ? make([{ container: whole.project, project: "." }], verdict === "sure") : [];
    }),
  );
  return found.flat();
}

const DOCKER_TIMEOUT_MS = 10_000;

async function readContainers(env: NodeJS.ProcessEnv): Promise<ContainerInfo[]> {
  const options = { env, timeoutMs: DOCKER_TIMEOUT_MS };
  const ids = (await query("docker", ["ps", "--quiet", "--no-trunc"], options)).split("\n").filter((id) => /^[0-9a-f]{64}$/.test(id));
  if (ids.length === 0) return [];
  // 환경 변수에는 비밀값이 있으므로 필요한 것만 읽는다
  const format = '{"id":{{json .Id}},"name":{{json .Name}},"workingDir":{{json .Config.WorkingDir}},"mounts":{{json .Mounts}},"ports":{{json .NetworkSettings.Ports}}}';
  const output = await query("docker", ["inspect", "--format", format, ...ids], options);
  return output.split("\n").flatMap((line) => {
    try {
      const info = JSON.parse(line) as ContainerInfo;
      return [{ ...info, name: info.name.replace(/^\//, ""), workingDir: info.workingDir || "/", mounts: info.mounts ?? [], ports: info.ports ?? {} }];
    } catch {
      return [];
    }
  });
}

/** 컨테이너 안의 프로세스들이 도는 폴더. 셸이 없는 이미지면 빈 배열 */
async function foldersInContainer({ id }: ContainerInfo, env: NodeJS.ProcessEnv): Promise<string[]> {
  const script = "for p in /proc/[0-9]*; do readlink $p/cwd; done 2>/dev/null";
  const output = await query("docker", ["exec", "--workdir", "/", id, "sh", "-c", script], { env, timeoutMs: DOCKER_TIMEOUT_MS });
  return [...new Set(output.split("\n").filter((line) => line.startsWith("/")))];
}

async function localCandidates(projectDir: string): Promise<Candidate[]> {
  const [servers, folders] = await Promise.all([servingFolders(), foldersUp(projectDir)]);
  const root = folders.at(-1)!;
  return servers.flatMap(({ folder, ports }) => {
    if (!isBelow(root, folder)) return [];
    const verdict = judge([folder], root, projectDir);
    if (!verdict) return [];
    return ports.map((port) => ({ url: `http://localhost:${port}/`, pathMappings: [{ container: projectDir, project: "." }], sure: verdict === "sure" }));
  });
}

/** 사용자가 이미 띄워 둔 이 프로젝트의 개발 서버를 찾는다. 막 켜지는 중이면 뜰 때까지 기다린다 */
export async function findRunning(
  projectDir: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
  onWait: () => void,
  waitMs = 90_000,
): Promise<Running> {
  const [local, containers] = await Promise.all([localCandidates(projectDir), readContainers(env)]);
  const candidates = [...local, ...(await containerCandidates(containers, projectDir, (container) => foldersInContainer(container, env)))];
  const deadline = Date.now() + waitMs;
  let answers: Answer[] = [];
  const pick = (answer: Answer, sure: boolean) => candidates.filter((item, index) => item.sure === sure && answers[index] === answer);
  let frontend: Candidate | null = null;
  for (let first = true; ; first = false) {
    answers = await Promise.all(candidates.map(({ url }) => ask(url, signal, 30_000)));
    signal.throwIfAborted();
    const maybe = pick("app", false);
    // 어느 앱인지 모르는 화면이 둘 이상이면 엉뚱한 화면을 열 수 있어 고르지 않는다
    frontend = pick("app", true)[0] ?? pick("app-error", true)[0] ?? (maybe.length === 1 ? maybe[0]! : null);
    // 포트는 열렸는데 답이 없으면 아직 켜지는 중이다
    if (frontend || pick("waiting", true).length === 0 || Date.now() >= deadline) break;
    if (first) onWait();
    await sleep(500, undefined, { signal });
  }

  const explain = (port: string): string => {
    const index = candidates.findIndex(({ url, sure }) => sure && new URL(url).port === port);
    if (index >= 0) {
      return answers[index] === "waiting"
        ? `${port}번 포트에 이 프로젝트의 서버가 떠 있지만 화면이 열리지 않습니다. 그 서버의 로그를 확인해 주세요.`
        : `${port}번 포트에 이 프로젝트가 떠 있지만 개발 모드가 아니라 스타일을 고칠 수 없습니다. next dev나 vite처럼 개발 모드로 다시 띄워 주세요.`;
    }
    const container = containers.find((item) => publishedPorts(item).includes(port));
    if (!container) return `${port}번 포트를 다른 프로그램이 쓰고 있습니다. 그 프로그램을 끄고 다시 열어 주세요.`;
    return `${port}번 포트를 Docker 컨테이너 ${container.name}이(가) 쓰고 있는데, 이 폴더의 코드를 연결해 쓰는 개발 서버인지 확인하지 못했습니다. 코드를 이미지에 복사해 넣은 컨테이너라면 파일을 고쳐도 화면이 바뀌지 않습니다. compose의 volumes로 폴더를 연결하거나 그 컨테이너를 끄고 다시 열어 주세요.`;
  };
  return { frontend, explain };
}
