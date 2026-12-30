import { execOk, exec, lines, type ExecOptions } from "./exec";
import { RunnerError } from "./errors";
import { SESSION_LABEL } from "./transform";

export async function checkDocker(signal?: AbortSignal): Promise<void> {
  const options = signal ? { signal } : {};
  await execOk(
    "docker",
    ["version", "--format", "{{.Server.Version}}"],
    "Docker에 연결할 수 없습니다. Docker Desktop이 켜져 있는지 확인해 주세요.",
    options,
  );
  await execOk("docker", ["compose", "version"], "Docker Compose를 찾을 수 없습니다. Docker Desktop을 최신 버전으로 설치해 주세요.", options);
}

export interface ComposeTarget {
  projectName: string;
  projectDir: string;
  file: string;
}

export const composeArgs = (target: ComposeTarget, ...args: string[]) => [
  "compose",
  "--ansi=never",
  "--progress=plain",
  `--project-name=${target.projectName}`,
  `--project-directory=${target.projectDir}`,
  `--file=${target.file}`,
  ...args,
];

export const compose = (target: ComposeTarget, args: string[], message: string, options: ExecOptions = {}) =>
  execOk("docker", composeArgs(target, ...args), message, { cwd: target.projectDir, ...options });

const KINDS = [
  { label: "컨테이너", list: ["container", "ls", "--all"], format: "{{.Names}}", remove: ["container", "rm", "--force", "--volumes"] },
  { label: "네트워크", list: ["network", "ls"], format: "{{.Name}}", remove: ["network", "rm"] },
  { label: "볼륨", list: ["volume", "ls"], format: "{{.Name}}", remove: ["volume", "rm"] },
];

const listKind = async (kind: (typeof KINDS)[number], sessionId: string) =>
  lines(
    await execOk(
      "docker",
      [...kind.list, "--filter", `label=${SESSION_LABEL}=${sessionId}`, "--format", kind.format],
      "Docker 자원 목록을 읽지 못했습니다.",
    ),
  );

export async function listSessionResources(sessionId: string): Promise<string[]> {
  const found = await Promise.all(
    KINDS.map(async (kind) => (await listKind(kind, sessionId)).map((name) => `${kind.label} ${name}`)),
  );
  return found.flat();
}

/** 세션 라벨이 붙은 컨테이너·네트워크·볼륨을 이 순서로 지운다. 이미지는 다음에 다시 쓰므로 남긴다 */
export async function removeSessionResources(sessionId: string): Promise<void> {
  for (const kind of KINDS) {
    const names = await listKind(kind, sessionId);
    if (names.length > 0) await exec("docker", [...kind.remove, ...names]);
  }
  await removeDanglingImages(sessionId);
  const remaining = await listSessionResources(sessionId);
  if (remaining.length > 0) throw new RunnerError("Docker 자원을 모두 지우지 못했습니다.", remaining.join("\n"));
}

async function removeDanglingImages(sessionId: string): Promise<void> {
  const ids = lines(
    await execOk(
      "docker",
      ["image", "ls", "--no-trunc", "--quiet", "--filter", "dangling=true", "--filter", `label=${SESSION_LABEL}=${sessionId}`],
      "이미지 목록을 읽지 못했습니다.",
    ),
  );
  for (const id of new Set(ids)) await exec("docker", ["image", "rm", "--no-prune", id]);
}
