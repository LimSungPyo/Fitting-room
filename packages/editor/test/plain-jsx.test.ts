import { describe, expect, it } from "vitest";
import { createEditor } from "../src/index";
import { Workspace } from "./helpers";

const manifest = (extra = {}) => JSON.stringify({ dependencies: { react: "19", ...extra } });
const wide = { rect: { x: 0, y: 0, width: 90, height: 36 }, text: "버튼" };
const BUTTON = `import styles from "./button.module.css";

type Props = { variant?: "primary" | "danger"; className?: string; children: React.ReactNode };

export function Button({ variant = "primary", className, ...props }: Props) {
  return <button className={\`\${styles.base} \${styles[variant]} \${className ?? ""}\`} {...props} />;
}
`;
const APP = `import { Button } from "./button";

export function App() {
  return (
    <main>
      <Button>저장</Button>
      <Button variant="danger">삭제</Button>
      <button className="plain">닫기</button>
    </main>
  );
}
`;

function shop(extra = {}, files: Record<string, string> = {}) {
  const project = new Workspace({
    "package.json": manifest(extra),
    "src/css.d.ts": 'declare module "*.css" { const names: Record<string, string>; export default names; }\n',
    "src/button.module.css": ".base { color: red; }\n",
    "src/button.tsx": BUTTON,
    "src/app.tsx": APP,
    ...files,
  });
  const pick = (...chain: [string, string][]) => ({ ...project.pick(...chain), ...wide });
  return { project, editor: createEditor(), pick };
}

describe("Tailwind가 없는 React", () => {
  it("쓰는 스타일 파일이 없으면 앱 전용 파일을 만들어 연결하고, 되돌리면 지운다", async () => {
    const { project, editor, pick } = shop();
    const before = project.snapshot();
    const picked = pick(["src/app.tsx", '<button className="plain"']);
    await editor.apply(project.dir, picked, "neon", "instance");
    expect(project.read("src/app.tsx")).toContain('import { Button } from "./button";\nimport "./fitting-room.css";\n');
    expect(project.read("src/app.tsx")).toContain('<button className="plain fr-neon">');
    expect(project.read("src/fitting-room.css")).toContain(".fr-neon:not(#fr):hover {");
    expect(project.typeErrors()).toEqual([]);
    await editor.undo(project.dir);
    expect(project.snapshot()).toEqual(before);
    await editor.redo(project.dir);
    expect(project.read("src/fitting-room.css")).toContain(".fr-neon");
    await editor.revert(project.dir, await editor.edits(project.dir));
    expect(project.snapshot()).toEqual(before);
  });

  it("CSS Modules를 쓰는 공용 버튼은 그 파일에 적고, 위험 버튼은 남긴다", async () => {
    const { project, editor, pick } = shop();
    const picked = pick(["src/button.tsx", "<button className"], ["src/app.tsx", "<Button>저장"]);
    const analysis = await editor.analyze(project.dir, picked);
    expect(analysis).toMatchObject({ componentName: "Button", currentVariant: "primary" });
    expect(analysis.scopes.map((s) => [s.available, s.usageCount])).toEqual([[true, 1], [true, 1], [true, 1]]);

    await editor.apply(project.dir, picked, "neon", "all");
    expect(project.read("src/button.tsx")).toContain('variant !== "danger" && styles["fr-neon"]].filter(Boolean).join(" ")}');
    expect(project.read("src/button.module.css")).toMatch(/^\.base \{ color: red; \}\n\/\* fitting-room fr-neon: 네온 \*\/\n\.fr-neon:not/);
    expect(project.typeErrors()).toEqual([]);

    await editor.apply(project.dir, picked, "clay", "variant");
    await editor.apply(project.dir, picked, "mono", "all");
    expect(project.read("src/button.tsx")).not.toMatch(/fr-(neon|clay)/);
    expect(project.read("src/button.module.css")).not.toMatch(/fr-(neon|clay)/);
    expect(project.typeErrors()).toEqual([]);

    await editor.apply(project.dir, picked, "neon", "instance");
    expect(project.read("src/app.tsx")).toContain('<Button className="fr-neon-this">저장</Button>');
    await editor.apply(project.dir, picked, "mono", "all");
    expect(project.read("src/app.tsx")).toContain("<Button>저장</Button>");
    // 마지막으로 쓰던 스타일이 빠졌으므로 만든 파일도 없앤다
    expect(Object.keys(project.snapshot())).not.toContain("src/fitting-room.css");
    expect(project.read("src/app.tsx")).toBe(APP);
  });

  describe("만든 스타일 파일이 비면", () => {
    const PLAIN = 'export const Side = () => <button className="plain">닫기</button>;\n';
    const NAMED = 'import { Button } from "./button"\n\nexport const Side = () => <Button>옆</Button>\n';
    const saveButton = (project: Workspace) => /<Button[^>]*>저장/.exec(project.read("src/app.tsx"))![0];
    const connected = /fitting-room(\.module)?\.css/;

    /** 두 파일을 앱 전용 파일에 연결하고, 옆 파일의 클래스는 사용자가 손으로 지운 상태 */
    async function connect(side: string, extra = {}, files = {}) {
      const { project, editor, pick } = shop(extra, { "src/side.tsx": side, ...files });
      const original = project.snapshot();
      const shared = () => pick(["src/button.tsx", "<button className"], ["src/app.tsx", saveButton(project)]);
      await editor.apply(project.dir, shared(), "neon", "instance");
      const tag = /<(button|Button)[^>]*>/.exec(side)![0];
      const picked = tag === "<Button>" ? pick(["src/button.tsx", "<button className"], ["src/side.tsx", tag]) : pick(["src/side.tsx", tag]);
      await editor.apply(project.dir, picked, "neon", "instance");
      expect(project.read("src/app.tsx")).toMatch(connected);
      expect(project.read("src/side.tsx")).toMatch(connected);
      project.write("src/side.tsx", project.read("src/side.tsx").replace(/<(button|Button)[^>]*>/, tag));
      return { project, editor, original, shared };
    }

    it.each([
      ["import가 없던 파일", PLAIN],
      ["import가 없던 CRLF 파일", PLAIN.replaceAll("\n", "\r\n")],
      ['"use client"만 있던 파일', `"use client";\n\n${PLAIN}`],
      ['바로 아래에 코드가 붙은 "use client"', `'use client' // 화면\n${PLAIN}`],
      ['CRLF와 "use client"', `"use client";\r\n\r\n${PLAIN.replaceAll("\n", "\r\n")}`],
      ["세미콜론이 없는 코드", NAMED],
      ['세미콜론이 없는 코드와 "use client", CRLF', `'use client'\n\n${NAMED}`.replaceAll('"', "'").replaceAll("\n", "\r\n")],
      ["import 줄 끝에 주석이 있는 파일", NAMED.replace('"./button"', '"./button" // 버튼')],
    ])("연결한 import를 모두 빼 처음과 똑같이 만들고, 한 번에 되돌린다: %s", async (_name, side) => {
      const { project, editor, original, shared } = await connect(side);
      const before = project.snapshot();
      const { files } = await editor.apply(project.dir, shared(), "mono", "all");
      const after = project.snapshot();
      expect(files.map(({ file }) => file).sort()).toEqual(["src/app.tsx", "src/button.module.css", "src/button.tsx", "src/fitting-room.css", "src/side.tsx"]);
      expect(Object.keys(after)).toEqual(Object.keys(original));
      expect(after["src/app.tsx"]).toBe(original["src/app.tsx"]);
      expect(after["src/side.tsx"]).toBe(side);
      expect(project.typeErrors()).toEqual([]);
      await editor.undo(project.dir);
      expect(project.snapshot()).toEqual(before);
      await editor.redo(project.dir);
      expect(project.snapshot()).toEqual(after);
    });

    it("Next pages의 CSS Modules import도 뺀다", async () => {
      const { project, editor, original, shared } = await connect(PLAIN, { next: "16" }, { "src/pages/about.tsx": "export default function About() { return null; }\n" });
      expect(project.read("src/side.tsx")).toContain('import fittingRoom from "./fitting-room.module.css";');
      await editor.apply(project.dir, shared(), "mono", "all");
      expect({ ...project.snapshot(), "src/button.tsx": "", "src/button.module.css": "" }).toEqual({ ...original, "src/button.tsx": "", "src/button.module.css": "" });
    });

    it("세부 조절로 만든 파일도 같다", async () => {
      const { project, editor, pick } = shop();
      const picked = () => pick(["src/button.tsx", "<button className"], ["src/app.tsx", saveButton(project)]);
      await editor.adjust(project.dir, picked(), { radius: 4 }, "instance");
      await editor.adjust(project.dir, picked(), { radius: 8 }, "instance");
      expect(project.read("src/app.tsx")).toMatch(connected);
      expect(project.read("src/fitting-room.css")).toContain("border-radius: 8px");
      await editor.apply(project.dir, picked(), "mono", "all");
      expect(project.read("src/app.tsx")).toBe(APP);
      expect(Object.keys(project.snapshot())).not.toContain("src/fitting-room.css");
    });

    it("사용자가 적은 CSS가 남으면 파일도 import도 둔다", async () => {
      const { project, editor, shared } = await connect(PLAIN);
      project.write("src/fitting-room.css", `${project.read("src/fitting-room.css")}.mine { color: red; }\n`);
      const side = project.read("src/side.tsx");
      await editor.apply(project.dir, shared(), "mono", "all");
      expect(project.read("src/fitting-room.css")).toBe(".mine { color: red; }\n");
      expect(project.read("src/app.tsx")).toContain('import "./fitting-room.css";');
      expect(project.read("src/side.tsx")).toBe(side);
    });

    it("사용자의 다른 스타일 import는 둔다", async () => {
      const { project, editor, shared } = await connect(PLAIN, {}, { "src/user.css": ".u { color: red; }\n" });
      project.write("src/side.tsx", project.read("src/side.tsx").replace('import "./fitting-room.css";\n', '$&import "./user.css";\n'));
      await editor.apply(project.dir, shared(), "mono", "all");
      expect(project.read("src/side.tsx")).toBe(`import "./user.css";\n${PLAIN}`);
      expect(project.read("src/user.css")).toBe(".u { color: red; }\n");
    });
  });

  it("clsx에는 인자로 더하고, 이미 연결한 CSS 파일을 쓴다", async () => {
    const app = 'import clsx from "clsx";\nimport "./app.scss";\n\nexport const App = ({ on }: { on: boolean }) => <button className={clsx("a", on && "b")}>열기</button>;\n';
    const { project, editor, pick } = shop({}, { "src/app.tsx": app, "src/app.scss": ".a { color: red; }" });
    await editor.apply(project.dir, pick(["src/app.tsx", "<button className"]), "neon", "instance");
    expect(project.read("src/app.tsx")).toContain('clsx("a", on && "b", "fr-neon")');
    expect(project.read("src/app.scss")).toContain(".a { color: red; }\n/* fitting-room fr-neon");
  });

  it("className을 덮어쓸 수 있으면 고치지 않는다", async () => {
    const { project, editor, pick } = shop({}, { "src/x.tsx": "export const X = (props: object) => <button className=\"a\" {...props} />;\n" });
    const { scopes } = await editor.analyze(project.dir, pick(["src/x.tsx", "<button"]));
    expect(scopes.every((s) => !s.available)).toBe(true);
  });

  it("펼친 props에 className이 올 수 있어도, 쓰는 곳에서 넘기지 않으면 고친다", async () => {
    const button = "export const Button = ({ kind, ...rest }: { kind?: string; className?: string }) => <button className=\"a\" {...rest} />;\n";
    const use = (props: string) => `import { Button } from "./button";\nexport const App = () => <main><Button${props} /></main>;\n`;
    const { project, editor, pick } = shop({}, { "src/button.tsx": button, "src/app.tsx": use("") });
    const picked = pick(["src/button.tsx", "<button className"], ["src/app.tsx", "<Button"]);
    expect((await editor.analyze(project.dir, picked)).scopes.map((s) => s.available)).toEqual([false, false, true]);
    project.write("src/app.tsx", use(' className="b"'));
    expect((await editor.analyze(project.dir, picked)).scopes.map((s) => s.available)).toEqual([false, false, false]);
  });

  it("Tailwind가 있으면 클래스로 고친다", async () => {
    const { project, editor, pick } = shop({ tailwindcss: "4" }, { "src/y.tsx": 'export const Y = () => <button className="p-2">열기</button>;\n' });
    await editor.apply(project.dir, pick(["src/y.tsx", "<button"]), "neon", "instance");
    expect(project.read("src/y.tsx")).toContain("bg-zinc-950");
  });
});
