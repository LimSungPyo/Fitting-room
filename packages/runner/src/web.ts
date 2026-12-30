import { setTimeout as sleep } from "node:timers/promises";
import { cancelled, RunnerError } from "./errors";
import type { ComposeService } from "./transform";

export interface WebCandidate {
  service: string;
  url: string;
  /** 사용자가 개발하는 화면일 가능성. 클수록 먼저 고른다 */
  rank: number;
}

export type Answer = "waiting" | "not-html" | "html-error" | "app-error" | "html" | "app";

const APP_MARKERS = /\/_next\/|\/@vite\/client|\/@react-refresh|id=["'](root|app|__next)["']|data-reactroot/;
const WEB_NAME = /web|front|client|app|ui|site|next|vite/i;

export function findCandidates(services: Record<string, ComposeService>): WebCandidate[] {
  return Object.entries(services)
    .flatMap(([service, config]) =>
      (config.ports ?? [])
        .filter((port) => (port.protocol ?? "tcp") === "tcp")
        .map((port) => ({
          service,
          url: `http://localhost:${port.published}`,
          rank:
            (config.build ? 4 : 0) +
            (config.volumes?.some((mount) => mount.type === "bind") ? 2 : 0) +
            (WEB_NAME.test(service) ? 1 : 0),
        })),
    )
    .sort((a, b) => b.rank - a.rank);
}

export function classify(status: number, contentType: string, body: string): Answer {
  if (!/text\/html|application\/xhtml/i.test(contentType)) return "not-html";
  const app = APP_MARKERS.test(body);
  if (status >= 200 && status < 300) return app ? "app" : "html";
  return app ? "app-error" : "html-error";
}

const GRACE_MS = 15_000;

/** 지금 골라도 되면 후보를, 더 기다려야 하면 null을 돌려준다 */
export function choose(
  candidates: WebCandidate[],
  answers: ReadonlyMap<WebCandidate, Answer>,
  sinceFirstHtmlMs: number,
  lastChance = false,
): WebCandidate | null {
  const by = (wanted: Answer) => candidates.find((candidate) => answers.get(candidate) === wanted);
  const app = by("app");
  if (app) return app;
  const html = by("html");
  if (html) {
    const better = candidates.some(
      (candidate) =>
        candidate !== html &&
        candidate.rank >= html.rank &&
        ["waiting", "app-error"].includes(answers.get(candidate) ?? "waiting"),
    );
    if (!better || lastChance || sinceFirstHtmlMs >= GRACE_MS) return html;
  }
  // 첫 화면이 404이거나 오류여도 개발 서버가 답하면 사용자에게 보여 주는 편이 낫다
  return lastChance || sinceFirstHtmlMs >= GRACE_MS ? (by("app-error") ?? null) : null;
}

async function ask(url: string, signal: AbortSignal): Promise<Answer> {
  try {
    const response = await fetch(url, {
      headers: { accept: "text/html" },
      // 첫 요청에서 컴파일하는 개발 서버는 답이 늦다
      signal: AbortSignal.any([signal, AbortSignal.timeout(60_000)]),
    });
    return classify(response.status, response.headers.get("content-type") ?? "", await response.text());
  } catch {
    return "waiting";
  }
}

export interface WaitOptions {
  timeoutMs: number;
  signal: AbortSignal;
  /** 지금 떠 있는 서비스 이름. 후보가 모두 꺼졌으면 기다리지 않는다 */
  runningServices: () => Promise<ReadonlySet<string>>;
}

export async function waitForWeb(candidates: WebCandidate[], options: WaitOptions): Promise<WebCandidate> {
  if (candidates.length === 0) {
    throw new RunnerError("포트를 연 서비스가 없어 화면을 띄울 수 없습니다. compose 파일의 ports를 확인해 주세요.");
  }
  const finished = new AbortController();
  const signal = AbortSignal.any([options.signal, finished.signal]);
  const answers = new Map<WebCandidate, Answer>();
  let firstHtmlAt: number | null = null;
  const polls = candidates.map(async (candidate) => {
    while (!signal.aborted) {
      const answer = await ask(candidate.url, signal);
      answers.set(candidate, answer);
      if (answer !== "waiting" && answer !== "not-html" && answer !== "html-error") firstHtmlAt ??= Date.now();
      await sleep(500, undefined, { signal }).catch(() => {});
    }
  });
  const deadline = Date.now() + options.timeoutMs;
  try {
    for (let round = 1; ; round++) {
      if (options.signal.aborted) throw cancelled();
      const lastChance = Date.now() >= deadline;
      const chosen = choose(candidates, answers, firstHtmlAt === null ? 0 : Date.now() - firstHtmlAt, lastChance);
      if (chosen) return chosen;
      if (lastChance) throw new RunnerError("제한 시간 안에 화면을 돌려주는 웹 서비스를 찾지 못했습니다.");
      if (round % 10 === 0) {
        const running = await options.runningServices();
        if (!candidates.some((candidate) => running.has(candidate.service))) {
          throw new RunnerError("웹 서비스가 시작하자마자 꺼졌습니다. 로그를 확인해 주세요.");
        }
      }
      await sleep(250);
    }
  } finally {
    finished.abort();
    await Promise.all(polls);
  }
}
