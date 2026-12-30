import { join, normalize, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { net, protocol, session } from "electron";

const SCHEME = "fitting-room";
export const APP_ORIGIN = `${SCHEME}://app`;

const BASE_POLICY = [
  "default-src 'none'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  // Monaco가 줄 위치를 style 속성으로 그린다.
  "style-src 'self' 'unsafe-inline'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
];
const POLICY = [...BASE_POLICY, "script-src 'self'", "connect-src 'self'"].join("; ");

export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ]);
}

/** file://은 권한이 넓어서, 빌드한 화면만 돌려주는 전용 주소를 쓴다. */
export function serveApp(rendererDir: string): void {
  protocol.handle(SCHEME, async (request) => {
    const url = new URL(request.url);
    const file = normalize(join(rendererDir, decodeURIComponent(url.pathname)));
    if (url.host !== "app" || !file.startsWith(rendererDir + sep)) {
      return new Response(null, { status: 404 });
    }
    const response = await net.fetch(pathToFileURL(file).href).catch(() => null);
    if (!response) return new Response(null, { status: 404 });
    const headers = new Headers(response.headers);
    headers.set("Content-Security-Policy", POLICY);
    headers.set("X-Content-Type-Options", "nosniff");
    return new Response(response.body, { status: response.status, headers });
  });
}

/** 개발 서버는 인라인 스크립트와 웹소켓으로 화면을 갱신하므로 그만큼만 푼다. */
export function applyDevPolicy(devUrl: string): void {
  const { host, origin } = new URL(devUrl);
  const policy = [
    ...BASE_POLICY,
    "script-src 'self' 'unsafe-inline'",
    `connect-src 'self' ws://${host}`,
  ].join("; ");
  session.defaultSession.webRequest.onHeadersReceived({ urls: [`${origin}/*`] }, (details, done) => {
    done({ responseHeaders: { ...details.responseHeaders, "Content-Security-Policy": [policy] } });
  });
}
