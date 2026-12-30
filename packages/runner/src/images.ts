import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { BuildCacheTracker } from "./cache";
import { compose, type ComposeTarget } from "./docker";
import { exec, type ExecOptions, lines } from "./exec";
import { isInside } from "./paths";
import { type ComposeBuild, type ComposeService, PROJECT_LABEL, stableJson } from "./transform";

const BUILD_KEY_LABEL = "dev.fitting-room.build-key";

/** 같은 원본 폴더는 언제나 같은 이미지 이름을 쓴다 */
export function imageNames(originalDir: string): { repository: string; projectLabel: string } {
  const hash = createHash("sha256").update(originalDir).digest("hex").slice(0, 12);
  const slug = path.basename(originalDir).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);
  return { repository: `fitting-room/${slug || "project"}-${hash}`, projectLabel: hash };
}

interface ImageInfo {
  Id: string;
  Config: { Labels?: Record<string, string> | null } | null;
}

async function inspectImage(name: string): Promise<ImageInfo | null> {
  const result = await exec("docker", ["image", "inspect", name]);
  return result.code === 0 ? ((JSON.parse(result.stdout) as ImageInfo[])[0] ?? null) : null;
}

export interface BuildInputs {
  worktreeRoot: string;
  /** 원본에서 복사한 git 제외 파일 */
  copiedFiles: string[];
}

/** 빌드 결과를 정하는 입력의 지문. 입력을 다 알 수 없으면 null이고, 그때는 늘 새로 빌드한다 */
async function buildKey(service: ComposeService, inputs: BuildInputs): Promise<string | null> {
  const build = service.build as ComposeBuild;
  if (build.secrets || build.ssh || build.no_cache || build.pull || typeof build.context !== "string") return null;
  const { labels: _labels, ...settings } = build;
  const parts = [stableJson([settings, service.platform ?? null]).replaceAll(inputs.worktreeRoot, "")];
  const contexts = [build.context, ...Object.values(build.additional_contexts ?? {})];
  if (build.dockerfile && path.isAbsolute(build.dockerfile)) contexts.push(build.dockerfile);
  for (const context of contexts) {
    if (!path.isAbsolute(context) || !isInside(inputs.worktreeRoot, context)) return null;
    const relative = path.relative(inputs.worktreeRoot, context).split(path.sep).join("/");
    const tree = await exec("git", ["rev-parse", "--verify", "--quiet", `HEAD:${relative}`], { cwd: inputs.worktreeRoot });
    if (tree.code !== 0) return null;
    parts.push(tree.stdout.trim());
    for (const file of inputs.copiedFiles) {
      if (isInside(context, file)) parts.push(createHash("sha256").update(await readFile(file)).digest("hex"));
    }
  }
  const dockerfile =
    (build.dockerfile_inline as string | undefined) ??
    (await readFile(path.resolve(build.context, build.dockerfile ?? "Dockerfile"), "utf8").catch(() => ""));
  // 사용자가 따로 만든 기반 이미지가 바뀌면 다시 빌드해야 한다
  for (const [, base] of dockerfile.matchAll(/^\s*FROM\s+(?:--\S+\s+)*(\S+)/gim)) {
    parts.push((await inspectImage(base!))?.Id ?? "-");
  }
  return createHash("sha256").update(parts.join("\0")).digest("hex");
}

/** 이미 있는 이미지로 충분한 서비스를 뺀다. 새로 빌드할 서비스에는 지문 라벨을 붙인다 */
export async function planBuilds(services: Record<string, ComposeService>, inputs: BuildInputs): Promise<string[]> {
  const plans = await Promise.all(
    Object.entries(services)
      .filter(([, service]) => service.build)
      .map(async ([name, service]): Promise<string | null> => {
        const image = service.image!;
        const [key, previous] = await Promise.all([buildKey(service, inputs), inspectImage(image)]);
        if (key && previous?.Config?.Labels?.[BUILD_KEY_LABEL] === key) return null;
        if (key) service.build!.labels = { ...service.build!.labels, [BUILD_KEY_LABEL]: key };
        return name;
      }),
  );
  return plans.filter((plan) => plan !== null);
}

/** 사용자에게 알릴 문장을 돌려준다 */
export async function runBuilds(
  target: ComposeTarget,
  plans: string[],
  sessionId: string,
  options: ExecOptions,
): Promise<string | null> {
  if (plans.length === 0) return null;
  const tracker = await BuildCacheTracker.start(sessionId);
  let notice: string | null = null;
  try {
    await compose(target, ["build", ...plans], "이미지를 빌드하지 못했습니다.", options);
  } finally {
    notice = await tracker.removeOwn();
  }
  return notice;
}

/** 새 빌드에 이름을 넘겨준 옛 이미지와, compose에서 사라진 서비스의 이미지를 지운다. 쓰는 중이면 남고 다음에 지워진다 */
export async function removeOldImages(repository: string, projectLabel: string, used: ReadonlySet<string>): Promise<void> {
  const owned = ["--filter", `label=${PROJECT_LABEL}=${projectLabel}`];
  const [tagged, dangling] = await Promise.all([
    exec("docker", ["image", "ls", repository, ...owned, "--format", "{{.Repository}}:{{.Tag}}"]),
    exec("docker", ["image", "ls", "--no-trunc", "--quiet", "--filter", "dangling=true", ...owned]),
  ]);
  const stale = lines(tagged.stdout).filter((name) => !name.endsWith(":<none>") && !used.has(name));
  for (const name of new Set([...lines(dangling.stdout), ...stale])) await exec("docker", ["image", "rm", "--no-prune", name]);
}
