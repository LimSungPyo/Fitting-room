import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeStyles } from "./styles";

export const BUTTON_FILE = "src/ui/button.tsx";
export const PAGE_FILE = "app/page.tsx";

// 실제 편집기는 이 설정으로 "@/ui/button"이 가리키는 파일을 찾는다.
const TSCONFIG = `{ "compilerOptions": { "jsx": "preserve", "paths": { "@/*": ["./src/*"] } } }
`;

const BUTTON_SOURCE = `import type { ComponentProps } from "react";

const VARIANT = {
  primary: "rounded-xl bg-stone-900 px-5 text-white hover:bg-stone-700",
  secondary: "rounded-xl border border-stone-300 bg-white px-5 text-stone-900",
  danger: "rounded-xl bg-red-600 px-5 text-white hover:bg-red-700",
};

type ButtonProps = ComponentProps<"button"> & { variant?: keyof typeof VARIANT };

export function Button({ variant = "primary", ...props }: ButtonProps) {
  return <button type="button" className={VARIANT[variant]} {...props} />;
}
`;

const PAGE_SOURCE = `import { Button } from "@/ui/button";

export default function HomePage() {
  return (
    <main>
      <h1>오늘의 원두</h1>
      <Button variant="primary">주문하기</Button>
      <Button variant="secondary">둘러보기</Button>
      <Button variant="secondary">매장 찾기</Button>
      <Button variant="danger">장바구니 비우기</Button>
      <button className="rounded-lg bg-amber-500 px-4 py-2 text-white">다시 담기</button>
    </main>
  );
}
`;

export function createFakeProject(): string {
  const dir = mkdtempSync(join(process.env["FITTING_ROOM_FAKE_ROOT"] ?? tmpdir(), "fitting-room-fake-"));
  mkdirSync(join(dir, "src/ui"), { recursive: true });
  mkdirSync(join(dir, "app"), { recursive: true });
  writeFileSync(join(dir, "tsconfig.json"), TSCONFIG);
  writeFileSync(join(dir, BUTTON_FILE), BUTTON_SOURCE);
  writeFileSync(join(dir, PAGE_FILE), PAGE_SOURCE);
  return dir;
}

export interface FakeButton {
  line: number;
  /** 공용 Button이 아니라 <button>을 바로 쓴 곳이면 null */
  variant: string | null;
  className: string;
  text: string;
}

export function readVariants(projectDir: string): Map<string, string> {
  const source = readFileSync(join(projectDir, BUTTON_FILE), "utf8");
  return new Map([...source.matchAll(/^ {2}"?([\w-]+)"?: "([^"]*)",$/gm)].map((match) => [match[1]!, match[2]!]));
}

export function readButtons(projectDir: string): FakeButton[] {
  const variants = readVariants(projectDir);
  const lines = readFileSync(join(projectDir, PAGE_FILE), "utf8").split("\n");
  return lines.flatMap((text, index): FakeButton[] => {
    const shared = /<Button variant="([^"]+)">([^<]+)</.exec(text);
    if (shared) {
      const variant = shared[1]!;
      return [{ line: index + 1, variant, className: variants.get(variant) ?? "", text: shared[2]! }];
    }
    const raw = /<button className="([^"]+)">([^<]+)</.exec(text);
    return raw ? [{ line: index + 1, variant: null, className: raw[1]!, text: raw[2]! }] : [];
  });
}

// 가짜 페이지에는 Tailwind가 없어서 나올 수 있는 클래스만 CSS로 옮겨 둔다.
const STYLE_CSS: Record<string, string> = {
  "outline-ink": "border:2px solid #1c1917;border-radius:0;background:transparent;color:#1c1917;padding:0 24px",
  "press-3d": "border-bottom:4px solid #134e4a;border-radius:8px;background:#0f766e;color:#fff;padding:0 24px;font-weight:700",
  "pill-amber": "border-radius:999px;background:#fcd34d;color:#0c0a09;padding:0 28px",
};
const BASE_CSS: [string, string][] = [
  ["bg-stone-900", "border-radius:12px;background:#1c1917;color:#fff"],
  ["border-stone-300", "border-radius:12px;border:1px solid #d6d3d1;background:#fff;color:#1c1917"],
  ["bg-red-600", "border-radius:12px;background:#dc2626;color:#fff"],
  ["bg-amber-500", "border-radius:8px;background:#b45309;color:#fff"],
];

function cssFor(className: string): string {
  const style = fakeStyles.find((item) => item.className === className);
  if (style) return STYLE_CSS[style.id] ?? "";
  return BASE_CSS.find(([name]) => className.includes(name))?.[1] ?? "";
}

export function renderPage(projectDir: string): string {
  const buttons = readButtons(projectDir)
    .map(
      ({ line, variant, className, text }) =>
        `<button type="button" data-line="${line}" data-variant="${variant ?? ""}" class="${className}" style="${cssFor(className)}">${text}</button>`,
    )
    .join("\n");
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>오늘의 원두</title>
<style>
  body { margin: 0; background: #fafaf9; color: #1c1917; font: 16px/1.6 -apple-system, "Apple SD Gothic Neo", sans-serif; }
  main { max-width: 720px; margin: 0 auto; padding: 64px 24px; }
  h1 { margin: 0; font-size: 36px; line-height: 1.3; }
  p { margin: 12px 0 28px; color: #57534e; }
  .row { display: flex; flex-wrap: wrap; gap: 12px; }
  button { min-height: 44px; border: 0; padding: 0 20px; font: 600 14px/1 inherit; font-family: inherit; }
  button:focus-visible, a:focus-visible { outline: 3px solid #0284c7; outline-offset: 2px; }
  a { display: inline-block; margin-top: 32px; color: #44403c; }
</style>
</head>
<body>
<main>
  <h1 data-line="6">오늘의 원두</h1>
  <p>매일 아침 볶아 바로 보내 드립니다.</p>
  <div class="row">${buttons}</div>
  <a href="https://example.com/">원두 이야기</a>
</main>
<script>
  // 실제 개발 서버의 자동 갱신을 흉내 낸다. 첫 확인 전에 바뀐 것도 놓치지 않게 처음 그린 모양과 견준다.
  let last = document.querySelector("main").outerHTML;
  setInterval(async () => {
    const html = await fetch("/").then((response) => response.text()).catch(() => null);
    if (!html) return;
    const next = new DOMParser().parseFromString(html, "text/html").querySelector("main");
    if (next.outerHTML === last) return;
    last = next.outerHTML;
    document.querySelector("main").replaceWith(next);
  }, 250);
</script>
</body>
</html>`;
}
