import { describe, expect, it } from "vitest";
import { type ComposeConfig, type ComposeService, countPorts, toPathMappings, transformCompose } from "../src/transform";

const ID = "0123456789ab";
const PROJECT = `fitting-room-${ID}`;
const ORIGINAL = "/work/shop";
const DATA = "/data";
const WORKTREE = `/data/sessions/${ID}/worktree`;

function run(config: ComposeConfig, realpath: (target: string) => string = (target) => target) {
  return transformCompose(config, {
    sessionId: ID,
    projectName: PROJECT,
    imageRepository: "fitting-room/shop-abc",
    projectLabel: "abc",
    paths: { originalRoot: ORIGINAL, gitCommonDir: `${ORIGINAL}/.git`, worktreeRoot: WORKTREE, dataDir: DATA, realpath },
    ports: Array.from({ length: countPorts(config) }, (_, index) => 44000 + index),
  });
}
const one = (service: ComposeService, rest: ComposeConfig = {}) => run({ ...rest, services: { web: service } });
const bind = (source: string, target = "/app") => ({ type: "bind", source, target });
const volume = (source: string | undefined, target: string) => ({ type: "volume", target, ...(source ? { source } : {}) });

describe("볼륨과 네트워크 이름", () => {
  it("이름을 명시한 볼륨도 세션 이름으로 바꾼다", () => {
    const { compose } = one({ image: "a" }, { volumes: { db: { name: "real-data" } } });
    expect(compose.volumes!.db).toEqual({ name: `${PROJECT}_db`, labels: { "dev.fitting-room.session": ID } });
  });

  it("external 볼륨과 네트워크는 새 자원으로 바꾼다", () => {
    const { compose } = one(
      { image: "a" },
      { volumes: { db: { name: "real-data", external: true } }, networks: { shared: { name: "proxy", external: true } } },
    );
    expect(compose.volumes!.db).not.toHaveProperty("external");
    expect(compose.networks!.shared).not.toHaveProperty("external");
    expect(JSON.stringify(compose)).not.toMatch(/real-data|proxy/);
  });

  it("어떤 볼륨과 네트워크든 이름이 세션 이름으로 시작하고 라벨이 붙는다", () => {
    const { compose } = one(
      { image: "a", volumes: [volume(undefined, "/cache"), volume("empty", "/e")] },
      { volumes: { empty: null, named: { name: "x", labels: { keep: "1" } } }, networks: { n: null } },
    );
    const all = [...Object.values(compose.volumes!), ...Object.values(compose.networks!)];
    expect(all).toHaveLength(5);
    for (const item of all) {
      expect(item!.name).toMatch(new RegExp(`^${PROJECT}_`));
      expect(item!.labels).toMatchObject({ "dev.fitting-room.session": ID });
    }
    expect(compose.volumes!.named!.labels).toMatchObject({ keep: "1" });
  });

  it("원격 저장소 드라이버는 버린다", () => {
    const { compose } = one(
      { image: "a" },
      { volumes: { nfs: { driver_opts: { type: "nfs", o: "addr=10.0.0.1,rw", device: ":/exports" } }, cloud: { driver: "rexray" } } },
    );
    expect(compose.volumes!.nfs).not.toHaveProperty("driver_opts");
    expect(compose.volumes!.cloud).not.toHaveProperty("driver");
  });

  it("볼륨 옵션으로 숨은 원본 폴더 연결도 worktree로 옮긴다", () => {
    const opts = { type: "none", o: "bind", device: `${ORIGINAL}/data` };
    const { compose, bindSources } = one({ image: "a" }, { volumes: { data: { driver_opts: opts } } });
    expect(compose.volumes!.data!.driver_opts).toMatchObject({ device: `${WORKTREE}/data` });
    expect(bindSources).toEqual([`${WORKTREE}/data`]);
  });

  it("고정 IP 대역을 없애 원본 프로젝트와 겹치지 않게 한다", () => {
    const { compose } = one(
      { image: "a", networks: { n: { ipv4_address: "10.9.0.2", aliases: ["api"] } } },
      { networks: { n: { ipam: { config: [{ subnet: "10.9.0.0/24" }] } } } },
    );
    expect(compose.networks!.n).not.toHaveProperty("ipam");
    expect(compose.services.web!.networks).toEqual({ n: { aliases: ["api"] } });
  });
});

describe("바인드 마운트", () => {
  it("원본 폴더를 가리키던 경로는 worktree로 옮긴다", () => {
    const { compose } = one({ image: "a", volumes: [bind(`${ORIGINAL}/src`), bind(ORIGINAL, "/all"), bind(`${WORKTREE}/app`, "/b")] });
    expect(compose.services.web!.volumes!.map((mount) => mount.source)).toEqual([`${WORKTREE}/src`, WORKTREE, `${WORKTREE}/app`]);
  });

  it.each([
    ["원본의 상위 폴더", "/work"],
    ["루트", "/"],
    ["원본의 .git", `${ORIGINAL}/.git`],
    ["원본의 .git 안쪽", `${ORIGINAL}/.git/hooks`],
    ["docker.sock", "/var/run/docker.sock"],
    ["docker.sock이 있는 폴더", "/var/run"],
    ["다른 이름의 Docker 소켓", "/home/me/.colima/docker.sock"],
    ["worktree의 상위 폴더로 나가 원본을 품는 경로", `/data/sessions/${ID}`],
  ])("%s은(는) 거부한다", (_name, source) => {
    expect(() => one({ image: "a", volumes: [bind(source)] })).toThrow(/열 수 없습니다/);
  });

  it("심볼릭 링크로 원본이나 소켓을 가리켜도 찾아낸다", () => {
    const links: Record<string, string> = { "/tmp/sock": "/run/docker.sock", "/tmp/repo": "/work" };
    const realpath = (target: string) => links[target] ?? target;
    for (const source of Object.keys(links)) {
      expect(() => run({ services: { web: { image: "a", volumes: [bind(source)] } } }, realpath)).toThrow(/열 수 없습니다/);
    }
  });

  it("worktree 안의 링크가 원본을 가리키면 worktree의 같은 폴더로 옮긴다", () => {
    const realpath = (target: string) => (target === `${WORKTREE}/link` ? `${ORIGINAL}/src` : target);
    const { compose } = run({ services: { web: { image: "a", volumes: [bind(`${WORKTREE}/link`)] } } }, realpath);
    expect(compose.services.web!.volumes![0]!.source).toBe(`${WORKTREE}/src`);
  });

  it("저장소 밖으로 나간 상대 경로는 원본 기준으로 되돌리고 알린다", () => {
    const { compose, outsideBinds } = one({ image: "a", volumes: [bind(`/data/sessions/${ID}/shared`)] });
    expect(compose.services.web!.volumes![0]!.source).toBe("/work/shared");
    expect(outsideBinds).toEqual(["/work/shared"]);
  });

  it("이름이 비슷할 뿐인 옆 폴더는 원본으로 여기지 않는다", () => {
    expect(one({ image: "a", volumes: [bind("/work/shop-data")] }).outsideBinds).toEqual(["/work/shop-data"]);
  });

  it("비밀값 파일과 빌드 폴더도 worktree로 옮긴다", () => {
    const { compose } = one(
      { build: { context: ORIGINAL, additional_contexts: { ui: `${ORIGINAL}/ui`, base: "docker-image://alpine" } } },
      { secrets: { key: { file: `${ORIGINAL}/key.txt` } } },
    );
    expect(compose.services.web!.build).toMatchObject({
      context: WORKTREE,
      additional_contexts: { ui: `${WORKTREE}/ui`, base: "docker-image://alpine" },
    });
    expect(compose.secrets!.key!.file).toBe(`${WORKTREE}/key.txt`);
  });
});

describe("서비스", () => {
  it("container_name과 프로필을 없애고 라벨을 붙인다", () => {
    const { compose } = one({ image: "a", container_name: "shop", profiles: ["dev"], labels: { keep: "1" } });
    expect(compose.name).toBe(PROJECT);
    expect(compose.services.web).toEqual({ image: "a", labels: { keep: "1", "dev.fitting-room.session": ID } });
  });

  it("모든 포트를 서로 다른 빈 포트로 바꾸고 127.0.0.1에만 연다", () => {
    const { compose } = one({ image: "a", ports: [{ target: 3000, published: "3000", host_ip: "0.0.0.0" }, { target: 80 }] });
    expect(compose.services.web!.ports).toEqual([
      { target: 3000, published: "44000", host_ip: "127.0.0.1" },
      { target: 80, published: "44001", host_ip: "127.0.0.1" },
    ]);
  });

  it.each<[string, ComposeService]>([
    ["호스트 네트워크", { network_mode: "host" }],
    ["다른 컨테이너의 네트워크", { network_mode: "container:db" }],
    ["다른 컨테이너의 볼륨", { volumes_from: ["container:db"] }],
    ["Docker API 소켓", { use_api_socket: true }],
  ])("%s를 쓰는 서비스는 거부한다", (_name, service) => {
    expect(() => one({ image: "a", ...service })).toThrow(/열 수 없습니다/);
  });

  it("입력을 바꾸지 않는다", () => {
    const config = { services: { web: { image: "a", container_name: "x", volumes: [bind(`${ORIGINAL}/src`)] } } };
    const before = structuredClone(config);
    run(config);
    expect(config).toEqual(before);
  });
});

describe("빌드 이미지", () => {
  it("사용자의 이미지 태그를 쓰지 않고 고정 이름을 쓴다", () => {
    const { compose } = one({
      image: "me/shop:latest",
      pull_policy: "build",
      build: { context: WORKTREE, tags: ["me/shop:v1"], cache_to: ["type=registry,ref=me/cache"] },
    });
    expect(JSON.stringify(compose)).not.toContain("me/");
    expect(compose.services.web!.image).toBe("fitting-room/shop-abc:web");
    expect(compose.services.web!.build!.labels).toEqual({ "dev.fitting-room.session": ID, "dev.fitting-room.project": "abc" });
  });

  it("빌드 설정이 같으면 이미지 하나만 만든다", () => {
    const { compose } = run({
      services: { web: { build: { context: WORKTREE, args: { A: "1", B: "2" } } }, api: { build: { args: { B: "2", A: "1" }, context: WORKTREE } } },
    });
    expect(compose.services.api!.image).toBe(compose.services.web!.image);
    expect(Object.values(compose.services).filter((service) => service.build)).toHaveLength(1);
  });

  it("다른 서비스가 빌드한 이미지를 이름으로 쓰던 서비스도 새 이미지를 쓴다", () => {
    const { compose } = run({ services: { web: { image: "shop", build: { context: WORKTREE } }, worker: { image: "shop" } } });
    expect(compose.services.worker!.image).toBe("fitting-room/shop-abc:web");
  });
});

describe("node_modules 볼륨 합치기", () => {
  const sources = (config: ComposeConfig) => {
    const { compose } = run(config);
    return {
      volumes: Object.keys(compose.volumes!),
      used: Object.values(compose.services).flatMap((service) => service.volumes!.map((mount) => mount.source)),
    };
  };
  const service = (source: string | undefined, extra: ComposeService = {}, target = "/app/node_modules"): ComposeService => ({
    build: { context: WORKTREE },
    volumes: [volume(source, target)],
    ...extra,
  });

  it("같은 이미지, 같은 경로면 이름 있는 볼륨과 익명 볼륨을 하나로 합친다", () => {
    const result = sources({ services: { a: service("a_nm"), b: service("b_nm"), c: service(undefined) }, volumes: { a_nm: {}, b_nm: {} } });
    expect(result.volumes).toEqual(["shared-node-modules-0"]);
    expect(new Set(result.used)).toEqual(new Set(["shared-node-modules-0"]));
  });

  it.each<[string, ComposeService]>([
    ["이미지가 다르면", service("b_nm", { build: { context: WORKTREE, target: "other" } })],
    ["경로가 다르면", service("b_nm", {}, "/srv/node_modules")],
    ["플랫폼이 다르면", service("b_nm", { platform: "linux/amd64" })],
    ["뜰 때마다 설치하면", service("b_nm", { command: ["sh", "-c", "npm install && npm run dev"] })],
    ["node_modules가 아니면", service("b_nm", {}, "/app/data")],
  ])("%s 합치지 않는다", (_name, other) => {
    const result = sources({ services: { a: service("a_nm"), b: other }, volumes: { a_nm: {}, b_nm: {} } });
    expect(result.used).toEqual(["a_nm", "b_nm"]);
  });

  it("다른 경로에서도 쓰는 볼륨은 합치지 않는다", () => {
    const both = service("a_nm", { volumes: [volume("a_nm", "/app/node_modules"), volume("a_nm", "/backup")] });
    expect(sources({ services: { a: both, b: service("b_nm") }, volumes: { a_nm: {}, b_nm: {} } }).volumes).toEqual(["a_nm", "b_nm"]);
  });
});

it("바인드 마운트로 컨테이너 경로 대응을 만든다", () => {
  const mounts = [bind(WORKTREE, "/app/"), bind(`${WORKTREE}/shop/src`, "/app/src"), bind("/work/shared", "/s"), volume("nm", "/app/node_modules")];
  expect(toPathMappings({ volumes: mounts }, `${WORKTREE}/shop`, WORKTREE)).toEqual([
    { container: "/app/src", project: "src" },
    { container: "/app", project: ".." },
  ]);
  expect(toPathMappings({ volumes: [bind(WORKTREE)] }, WORKTREE, WORKTREE)).toEqual([{ container: "/app", project: "." }]);
});
