import { setTimeout as sleep } from "node:timers/promises";

export type Answer = "waiting" | "not-html" | "html-error" | "app-error" | "html" | "app";

const APP_MARKERS = /\/_next\/|\/@vite\/client|\/@react-refresh|\/static\/js\/bundle\.js/;

export function classify(status: number, contentType: string, body: string): Answer {
  if (!/text\/html|application\/xhtml/i.test(contentType)) return "not-html";
  const app = APP_MARKERS.test(body);
  if (status >= 200 && status < 300) return app ? "app" : "html";
  return app ? "app-error" : "html-error";
}

/** next start로 띄운 배포용 화면에는 코드 위치 정보가 없어 요소를 고를 수 없다 */
async function isProductionNext(url: string, body: string, signal: AbortSignal): Promise<boolean> {
  const base = /["'(](\/[^"'\s]*?)?\/_next\//.exec(body);
  if (!base) return false;
  const response = await fetch(new URL(`${base[1] ?? ""}/__nextjs_original-stack-frames`, url), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ frames: [], isServer: false, isEdgeServer: false, isAppDirectory: true }),
    signal,
  });
  await response.body?.cancel();
  return !response.ok;
}

export async function ask(url: string, stop: AbortSignal | undefined, timeoutMs = 60_000): Promise<Answer> {
  const signal = AbortSignal.any([...(stop ? [stop] : []), AbortSignal.timeout(timeoutMs)]);
  try {
    const response = await fetch(url, { headers: { accept: "text/html" }, signal });
    const body = await response.text();
    const answer = classify(response.status, response.headers.get("content-type") ?? "", body);
    if (answer.startsWith("app") && (await isProductionNext(url, body, signal))) return "html";
    return answer;
  } catch {
    return "waiting";
  }
}

const LOCAL_URL = /\b(https?):\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1?\]):(\d+)(\/[^\s"'<>)]*)?/g;

/** 로그에 찍힌 이 컴퓨터의 주소. 쿠키와 CORS가 어긋나지 않게 이름은 모두 localhost로 맞춘다 */
export function urlsIn(line: string): string[] {
  return [...line.matchAll(LOCAL_URL)].map(([, protocol, port, path]) => `${protocol}://localhost:${port}${path ?? "/"}`);
}

const GRACE_MS = 15_000;

/** 지금 골라도 되면 주소를, 더 기다려야 하면 null을 돌려준다. answers는 먼저 볼 것부터 늘어놓는다 */
export function choose(answers: ReadonlyMap<string, Answer>, sinceFirstMs: number): string | null {
  const by = (wanted: Answer) => [...answers].find(([, answer]) => answer === wanted)?.[0] ?? null;
  // 첫 화면이 404이거나 오류여도 개발 서버가 답하면 사용자에게 보여 주는 편이 낫다
  return by("app") ?? (sinceFirstMs >= GRACE_MS ? (by("app-error") ?? by("html")) : null);
}

/** 개발 서버가 화면을 돌려줄 때까지 기다린다. 제한 시간을 넘기면 null */
export async function waitForWeb(candidates: () => Promise<string[]>, timeoutMs: number, signal: AbortSignal): Promise<string | null> {
  const answers = new Map<string, Answer>();
  const asking = new Set<string>();
  const stop = new AbortController();
  const both = AbortSignal.any([signal, stop.signal]);
  const deadline = Date.now() + timeoutMs;
  let firstAt: number | null = null;
  try {
    for (;;) {
      const urls = await candidates();
      signal.throwIfAborted();
      for (const url of urls) {
        if (asking.has(url)) continue;
        asking.add(url);
        // 첫 요청에서 컴파일하는 개발 서버는 답이 늦으므로 기다리지 않고 다음 후보로 넘어간다
        void ask(url, both).then((answer) => {
          answers.set(url, answer);
          if (/^(app|html)/.test(answer) && answer !== "html-error") firstAt ??= Date.now();
          asking.delete(url);
        });
      }
      const ordered = new Map(urls.map((url) => [url, answers.get(url) ?? "waiting"]));
      const lastChance = Date.now() >= deadline;
      const chosen = choose(ordered, lastChance ? Infinity : firstAt === null ? 0 : Date.now() - firstAt);
      if (chosen || lastChance) return chosen;
      await sleep(300, undefined, { signal });
    }
  } finally {
    stop.abort();
  }
}
