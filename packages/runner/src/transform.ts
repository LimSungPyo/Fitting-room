import path from "node:path";
import { RunnerError } from "./errors";
import { isInside, type PathContext, toSessionPath } from "./paths";

export const SESSION_LABEL = "dev.fitting-room.session";
export const PROJECT_LABEL = "dev.fitting-room.project";

type Dict = Record<string, unknown>;

export interface ComposeMount extends Dict {
  type: string;
  source?: string;
  target: string;
  read_only?: boolean;
  volume?: Dict;
}

export interface ComposePort extends Dict {
  target: number;
  published?: string;
  protocol?: string;
}

export interface ComposeBuild extends Dict {
  context?: string;
  dockerfile?: string;
  additional_contexts?: Record<string, string>;
  args?: Dict;
  labels?: Record<string, string>;
}

export interface ComposeService extends Dict {
  image?: string;
  platform?: string;
  build?: ComposeBuild;
  volumes?: ComposeMount[];
  ports?: ComposePort[];
  environment?: Dict;
}

/** `docker compose config --format json`의 결과. 다루지 않는 항목은 그대로 넘긴다 */
export interface ComposeConfig extends Dict {
  name?: string;
  services?: Record<string, ComposeService>;
  volumes?: Record<string, Dict | null>;
  networks?: Record<string, Dict | null>;
  secrets?: Record<string, Dict>;
  configs?: Record<string, Dict>;
}

export interface TransformOptions {
  sessionId: string;
  projectName: string;
  /** 원본 폴더 경로로 만든 고정 이름. 서비스 이름이 태그가 된다 */
  imageRepository: string;
  projectLabel: string;
  paths: PathContext;
  /** countPorts()개의 빈 호스트 포트 */
  ports: number[];
}

export interface TransformResult {
  compose: ComposeConfig & { services: Record<string, ComposeService> };
  /** worktree 안에 있어야 하는 바인드 마운트 원본 */
  bindSources: string[];
  /** 저장소 밖의 폴더를 그대로 연결해 사용자에게 알릴 것 */
  outsideBinds: string[];
}

export const countPorts = (config: ComposeConfig) =>
  Object.values(config.services ?? {}).reduce((sum, service) => sum + (service.ports?.length ?? 0), 0);

export function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    inner && typeof inner === "object" && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : inner,
  );
}

const withLabels = (existing: unknown, labels: Record<string, string>): Record<string, string> => ({
  ...(existing as Record<string, string> | null | undefined),
  ...labels,
});

const imageTag = (repository: string, service: string) => `${repository}:${service.replace(/^[.-]/, "_")}`;

export function transformCompose(input: ComposeConfig, options: TransformOptions): TransformResult {
  const { sessionId, projectName, paths } = options;
  const config = structuredClone(input);
  const services = config.services ?? {};
  const sessionLabels = { [SESSION_LABEL]: sessionId };
  const bindSources = new Set<string>();
  const outsideBinds = new Set<string>();
  const move = (raw: string, usage: string) => toSessionPath(raw, paths, usage);
  const bind = (raw: string, usage: string) => {
    const moved = move(raw, usage);
    (isInside(paths.worktreeRoot, moved) ? bindSources : outsideBinds).add(moved);
    return moved;
  };

  config.name = projectName;
  const freePorts = [...options.ports];
  for (const [name, service] of Object.entries(services)) {
    rejectSharedHost(name, service);
    // 프로필은 config 단계에서 이미 골라졌다. 남겨 두면 실행할 때 서비스가 빠진다
    for (const key of ["container_name", "profiles", "develop", "external_links", "env_file", "label_file"]) delete service[key];
    service.labels = withLabels(service.labels, sessionLabels);
    limitToOne(service);
    for (const port of service.ports ?? []) {
      const published = freePorts.shift();
      if (published === undefined) throw new RunnerError("빈 포트가 모자랍니다.");
      port.published = String(published);
      port.host_ip = "127.0.0.1";
    }
    for (const mount of service.volumes ?? []) {
      if (mount.type === "bind" && mount.source) mount.source = bind(mount.source, `${name} 서비스의 폴더 연결`);
    }
    if (service.build) moveBuildPaths(name, service.build, move);
  }

  renameNetworks(config, projectName, sessionLabels);
  renameVolumes(config, projectName, sessionLabels, (raw, name) => bind(raw, `${name} 볼륨`));
  for (const [name, file] of [...Object.entries(config.secrets ?? {}), ...Object.entries(config.configs ?? {})]) {
    if (typeof file.file === "string") file.file = bind(file.file, `${name} 비밀값·설정 파일`);
  }
  assignImages(services, options, sessionLabels);
  shareNodeModules(config, projectName, sessionLabels);
  return { compose: { ...config, services }, bindSources: [...bindSources], outsideBinds: [...outsideBinds] };
}

function rejectSharedHost(name: string, service: ComposeService): void {
  if (service.network_mode === "host") {
    throw new RunnerError(`${name} 서비스가 호스트 네트워크를 그대로 써서 따로 격리해 열 수 없습니다.`);
  }
  const joined = [service.network_mode, service.pid, service.ipc, ...((service.volumes_from as string[]) ?? [])];
  if (joined.some((value) => typeof value === "string" && value.startsWith("container:"))) {
    throw new RunnerError(`${name} 서비스가 이미 떠 있는 다른 컨테이너를 함께 써서 열 수 없습니다.`);
  }
  if (service.use_api_socket) {
    throw new RunnerError(`${name} 서비스가 Docker 소켓에 접근하게 되어 열 수 없습니다.`);
  }
}

/** 호스트 포트를 하나로 고정하므로 복제본을 여러 개 띄우면 포트가 겹친다 */
function limitToOne(service: ComposeService): void {
  if (Number(service.scale) > 1) service.scale = 1;
  const deploy = service.deploy as Dict | undefined;
  if (Number(deploy?.replicas) > 1) deploy!.replicas = 1;
}

function moveBuildPaths(name: string, build: ComposeBuild, move: (raw: string, usage: string) => string): void {
  const usage = `${name} 서비스의 빌드 폴더`;
  // git 주소처럼 경로가 아닌 값은 그대로 둔다
  if (build.context && path.isAbsolute(build.context)) build.context = move(build.context, usage);
  if (build.dockerfile && path.isAbsolute(build.dockerfile)) build.dockerfile = move(build.dockerfile, usage);
  for (const [key, value] of Object.entries(build.additional_contexts ?? {})) {
    if (path.isAbsolute(value)) build.additional_contexts![key] = move(value, usage);
  }
  // 사용자의 이미지 태그를 덮어쓰거나 사용자의 캐시 저장소에 쓰지 않는다
  delete build.tags;
  delete build.cache_to;
}

function renameNetworks(config: ComposeConfig, projectName: string, labels: Record<string, string>): void {
  const networks = { ...config.networks };
  networks.default ??= {};
  for (const [key, raw] of Object.entries(networks)) {
    const network: Dict = { ...raw };
    delete network.external;
    // 고정 대역과 브리지 이름은 원본 프로젝트가 떠 있으면 겹친다
    delete network.ipam;
    const driverOptions = { ...(network.driver_opts as Dict | undefined) };
    delete driverOptions["com.docker.network.bridge.name"];
    if (network.driver_opts) network.driver_opts = driverOptions;
    networks[key] = { ...network, name: `${projectName}_${key}`, labels: withLabels(network.labels, labels) };
  }
  config.networks = networks;
  for (const service of Object.values(config.services ?? {})) {
    if (!service.networks || Array.isArray(service.networks)) continue;
    for (const attachment of Object.values(service.networks as Record<string, Dict | null>)) {
      delete attachment?.ipv4_address;
      delete attachment?.ipv6_address;
    }
  }
}

function renameVolumes(
  config: ComposeConfig,
  projectName: string,
  labels: Record<string, string>,
  bind: (raw: string, name: string) => string,
): void {
  const volumes: Record<string, Dict> = {};
  for (const [key, raw] of Object.entries(config.volumes ?? {})) {
    // 이름과 external을 버려야 down -v가 사용자의 원래 볼륨을 지우지 않는다.
    // 드라이버도 버려야 NFS 같은 실제 저장소에 쓰지 않는다. 로컬 폴더 연결만 규칙을 거쳐 남긴다
    const volume: Dict = { name: `${projectName}_${key}`, labels: withLabels(raw?.labels, labels) };
    const opts = raw?.driver_opts as Record<string, string> | undefined;
    if (opts?.device && path.isAbsolute(opts.device) && /(^|,)r?bind(,|$)/.test(opts.o ?? "")) {
      volume.driver = "local";
      volume.driver_opts = { ...opts, device: bind(opts.device, key) };
    } else if (opts?.type === "tmpfs") {
      volume.driver = "local";
      volume.driver_opts = opts;
    }
    volumes[key] = volume;
  }
  for (const [name, service] of Object.entries(config.services ?? {})) {
    let index = 0;
    for (const mount of service.volumes ?? []) {
      if (mount.type !== "volume" || mount.source) continue;
      // 익명 볼륨에는 라벨을 붙일 수 없어, 강제 종료 뒤에도 찾을 수 있게 이름을 준다
      let key: string;
      do key = `anonymous-${name}-${index++}`;
      while (volumes[key]);
      mount.source = key;
      volumes[key] = { name: `${projectName}_${key}`, labels: { ...labels } };
    }
  }
  config.volumes = volumes;
}

/** 빌드 설정이 완전히 같은 서비스는 이미지 하나를 함께 쓴다 */
function assignImages(
  services: Record<string, ComposeService>,
  options: TransformOptions,
  labels: Record<string, string>,
): void {
  const owners = new Map<string, string>();
  const ownerOf = new Map<string, string>();
  const builtImages = new Map<string, Set<string>>();
  const built = Object.entries(services).filter(([, service]) => service.build);
  for (const [name, service] of built) {
    const key = stableJson([service.build, service.platform ?? null]);
    const owner = owners.get(key) ?? name;
    owners.set(key, owner);
    ownerOf.set(name, owner);
    if (service.image) {
      const tags = builtImages.get(service.image) ?? new Set();
      builtImages.set(service.image, tags.add(imageTag(options.imageRepository, owner)));
    }
  }
  for (const [name, service] of Object.entries(services)) {
    const owner = ownerOf.get(name);
    if (!owner) {
      // 다른 서비스가 빌드하는 이미지를 이름으로 가리키던 경우
      const tags = service.image ? builtImages.get(service.image) : undefined;
      if (tags?.size === 1) {
        service.image = [...tags][0]!;
        delete service.pull_policy;
      }
      continue;
    }
    service.image = imageTag(options.imageRepository, owner);
    delete service.pull_policy;
    if (owner !== name) {
      delete service.build;
      continue;
    }
    const build = service.build!;
    build.labels = withLabels(build.labels, { ...labels, [PROJECT_LABEL]: options.projectLabel });
    for (const [key, value] of Object.entries(build.additional_contexts ?? {})) {
      const target = value.startsWith("service:") ? ownerOf.get(value.slice("service:".length)) : undefined;
      if (target) build.additional_contexts![key] = `service:${target}`;
    }
  }
}

const INSTALLS = /\b(npm|pnpm|yarn|bun)\s+(ci|i|install|add)\b|\byarn\s*(&&|;|$)/;

function shareNodeModules(config: ComposeConfig, projectName: string, labels: Record<string, string>): void {
  const volumes = config.volumes as Record<string, Dict>;
  const uses = new Map<string, { service: ComposeService; mount: ComposeMount }[]>();
  for (const service of Object.values(config.services ?? {})) {
    for (const mount of service.volumes ?? []) {
      if (mount.type === "volume" && mount.source) {
        uses.set(mount.source, [...(uses.get(mount.source) ?? []), { service, mount }]);
      }
    }
  }
  const groups = new Map<string, string[]>();
  for (const [source, users] of uses) {
    const keys = new Set(
      users.map(({ service, mount }) => {
        const command = [service.entrypoint, service.command].flat().join(" ");
        const shareable =
          service.image &&
          path.posix.basename(path.posix.normalize(mount.target)) === "node_modules" &&
          !service.volumes_from &&
          // 뜰 때마다 설치하는 서비스끼리 합치면 같은 폴더에 동시에 쓴다
          !INSTALLS.test(command) &&
          !volumes[source]?.driver_opts;
        return shareable
          ? stableJson([
              service.image,
              service.platform ?? null,
              service.user ?? null,
              path.posix.normalize(mount.target),
              mount.read_only ?? false,
              mount.volume ?? {},
            ])
          : null;
      }),
    );
    const [key] = keys;
    if (keys.size === 1 && key) groups.set(key, [...(groups.get(key) ?? []), source]);
  }
  let index = 0;
  for (const sources of groups.values()) {
    if (sources.length < 2) continue;
    let shared: string;
    do shared = `shared-node-modules-${index++}`;
    while (volumes[shared]);
    volumes[shared] = { name: `${projectName}_${shared}`, labels: { ...labels } };
    for (const source of sources) {
      for (const { mount } of uses.get(source)!) mount.source = shared;
      delete volumes[source];
    }
  }
}

/** 서비스의 바인드 마운트를 컨테이너 경로 → projectDir 기준 경로로 바꾼다. 안쪽 경로가 먼저 온다 */
export function toPathMappings(
  service: ComposeService | undefined,
  projectDir: string,
  worktreeRoot: string,
): { container: string; project: string }[] {
  return (service?.volumes ?? [])
    .filter((mount) => mount.type === "bind" && mount.source && isInside(worktreeRoot, mount.source))
    .map((mount) => ({
      container: path.posix.normalize(mount.target).replace(/(.)\/$/, "$1"),
      project: path.relative(projectDir, mount.source!).split(path.sep).join("/") || ".",
    }))
    .sort((a, b) => b.container.length - a.container.length);
}
