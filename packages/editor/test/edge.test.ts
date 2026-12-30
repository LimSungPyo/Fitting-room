import { chmodSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { getStyle } from "@fitting-room/catalog";
import { beforeEach, describe, expect, it } from "vitest";
import { writeAll } from "../src/history";
import { createEditor } from "../src/index";
import { Project } from "../src/project";
import { changedLines, sorted, Workspace } from "./helpers";

const BUTTON = "src/ui/button.tsx";
const PAGE = "app/page.tsx";
const HOST: [string, string] = [BUTTON, "<button type={type}"];

let shop: Workspace;
let editor: ReturnType<typeof createEditor>;
beforeEach(() => {
  shop = new Workspace("sample");
  editor = createEditor();
});
const secondary = () => shop.pick(HOST, [PAGE, `<Button variant="secondary"`]);
const swap = (file: string, from: string, to: string) => {
  expect(shop.read(file)).toContain(from);
  shop.write(file, shop.read(file).replace(from, to));
};

describe("되돌리기", () => {
  it("여러 번 적용한 것을 차례로 되돌리고 다시 적용한다", async () => {
    const start = shop.snapshot();
    const first = await editor.apply(shop.dir, secondary(), "neon", "instance");
    const middle = shop.snapshot();
    await editor.apply(shop.dir, shop.pick(HOST, [PAGE, "<Button>주문하기"]), "clay", "all");
    const end = shop.snapshot();

    await editor.undo(shop.dir);
    expect(shop.snapshot()).toEqual(middle);
    const undone = await editor.undo(shop.dir);
    expect(undone!.editId).toBe(first.editId);
    expect(undone!.files[0]!.before).toBe(first.files[0]!.after);
    expect(shop.snapshot()).toEqual(start);
    expect(await editor.undo(shop.dir)).toBeNull();
    expect(await editor.changes(shop.dir)).toEqual([]);

    await editor.redo(shop.dir);
    await editor.redo(shop.dir);
    expect(shop.snapshot()).toEqual(end);
    expect(await editor.redo(shop.dir)).toBeNull();
  });

  it("changes는 처음과 지금의 차이를 파일마다 하나로 모은다", async () => {
    const before = shop.read(BUTTON);
    await editor.apply(shop.dir, secondary(), "neon", "variant");
    await editor.apply(shop.dir, secondary(), "clay", "variant");
    expect(await editor.changes(shop.dir)).toEqual([{ file: BUTTON, before, after: shop.read(BUTTON) }]);
  });

  it("새로 적용하면 다시 적용할 기록은 사라진다", async () => {
    await editor.apply(shop.dir, secondary(), "neon", "variant");
    await editor.undo(shop.dir);
    await editor.apply(shop.dir, secondary(), "clay", "variant");
    expect(await editor.redo(shop.dir)).toBeNull();
  });

  it("그사이 사용자가 다른 줄을 고쳤으면 그 내용은 두고 앱이 바꾼 줄만 되돌린다", async () => {
    // 앱으로 고치기 전부터 커밋하지 않은 변경이 있는 상황
    swap(PAGE, "매일 아침 볶아", "매일 저녁 볶아");
    const start = shop.read(PAGE);
    await editor.apply(shop.dir, secondary(), "neon", "instance");
    swap(PAGE, "오늘의 원두", "내일의 원두");
    shop.write(PAGE, `// 맨 위에 추가\n${shop.read(PAGE)}`);
    const mine = (text: string) => `// 맨 위에 추가\n${text.replace("오늘의 원두", "내일의 원두")}`;

    const page = (await editor.changes(shop.dir)).find((change) => change.file === PAGE)!;
    expect(page.before).toBe(mine(start));
    expect(changedLines(page.before, page.after).added).toHaveLength(1);

    const now = shop.snapshot();
    await editor.undo(shop.dir);
    expect(shop.read(PAGE)).toBe(mine(start));
    expect(await editor.changes(shop.dir)).toEqual([]);
    await editor.redo(shop.dir);
    expect(shop.snapshot()).toEqual(now);
  });

  it("앱이 바꾼 줄을 사용자가 다시 고쳤으면 다른 파일까지 아무것도 덮어쓰지 않는다", async () => {
    await editor.apply(shop.dir, secondary(), "neon", "instance");
    swap(PAGE, 'variant="neon"', 'variant="neon" disabled');
    const now = shop.snapshot();
    await expect(editor.undo(shop.dir)).rejects.toThrow(/app\/page\.tsx.*덮어쓰지 않았습니다/);
    await expect(editor.revert(shop.dir, await editor.edits(shop.dir))).rejects.toThrow(/덮어쓰지 않았습니다/);
    expect(shop.snapshot()).toEqual(now);
    expect(await editor.changes(shop.dir)).toHaveLength(2);
    swap(PAGE, 'variant="neon" disabled', 'variant="neon"');
    expect(await editor.undo(shop.dir)).not.toBeNull();
  });

  it("저장해 둔 수정으로 새 편집기에서도 모두 되돌린다", async () => {
    const start = shop.snapshot();
    await editor.apply(shop.dir, secondary(), "neon", "instance");
    await editor.apply(shop.dir, shop.pick(HOST, [PAGE, "<Button>주문하기"]), "clay", "all");
    const saved = JSON.parse(JSON.stringify(await editor.edits(shop.dir)));
    expect(saved).toHaveLength(2);

    await editor.forget(shop.dir);
    expect(await editor.changes(shop.dir)).toEqual([]);
    expect(await editor.undo(shop.dir)).toBeNull();

    const next = createEditor();
    expect(await next.revert(shop.dir, saved)).toHaveLength(2);
    expect(shop.snapshot()).toEqual(start);
    // 이미 되돌린 뒤에 다시 불러도 그대로다
    expect(await next.revert(shop.dir, saved)).toEqual([]);
  });

  it("이미 같은 모양이면 기록을 남기지 않는다", async () => {
    await editor.apply(shop.dir, secondary(), "neon", "variant");
    expect((await editor.apply(shop.dir, secondary(), "neon", "variant")).files).toEqual([]);
    await editor.undo(shop.dir);
    expect(await editor.undo(shop.dir)).toBeNull();
  });
});

describe("쓰기 안전", () => {
  it("두 번째 파일에서 실패하면 첫 번째 파일도 되돌린다", () => {
    const before = shop.snapshot();
    const project = new Project(shop.dir, new Map());
    const files = [BUTTON, PAGE].map((file) => ({ file, before: shop.read(file), after: "바뀜" }));
    let count = 0;
    const failing = (file: string, text: string) => {
      writeFileSync(file, text);
      if (++count === 2) throw new Error("디스크 오류");
    };
    expect(() => writeAll(project, files, failing)).toThrow(/모두 원래대로/);
    expect(count).toBe(2);
    expect(shop.snapshot()).toEqual(before);
  });

  it("실제로 쓸 수 없는 파일이 있어도 모두 그대로 남는다", async () => {
    const before = shop.snapshot();
    chmodSync(path.join(shop.dir, PAGE), 0o444);
    await expect(editor.apply(shop.dir, secondary(), "neon", "instance")).rejects.toThrow(/모두 원래대로/);
    expect(shop.snapshot()).toEqual(before);
    expect(await editor.undo(shop.dir)).toBeNull();
  });

  it("심볼릭 링크로 프로젝트 밖을 가리키는 파일은 고치지 않는다", async () => {
    const outside = mkdtempSync(path.join(tmpdir(), "fitting-room-outside-"));
    try {
      const target = path.join(outside, "ui");
      renameSync(path.join(shop.dir, "src/ui"), target);
      symlinkSync(target, path.join(shop.dir, "src/ui"));
      const text = readFileSync(path.join(target, "button.tsx"), "utf8");
      const { scopes } = await editor.analyze(shop.dir, secondary());
      expect(scopes.every((s) => !s.available && s.reason)).toBe(true);
      for (const scope of ["instance", "variant", "all"] as const) {
        await expect(editor.apply(shop.dir, secondary(), "neon", scope)).rejects.toThrow();
      }
      expect(readFileSync(path.join(target, "button.tsx"), "utf8")).toBe(text);
      expect(() => writeAll(new Project(shop.dir, new Map()), [{ file: BUTTON, before: text, after: "바뀜" }])).toThrow(/안전하게 고칠 수 없습니다/);
    } finally {
      rmSync(outside, { recursive: true });
    }
  });

  it("node_modules와 상위 폴더 경로는 고치지 않는다", async () => {
    mkdirSync(path.join(shop.dir, "node_modules/kit"), { recursive: true });
    shop.write("node_modules/kit/a.tsx", `export const A = () => <button className="px-2">가</button>;\n`);
    for (const file of ["node_modules/kit/a.tsx", "../밖.tsx"]) {
      const picked = { ...secondary(), chain: [{ name: "", location: { file, line: 1, column: 24 } }] };
      expect((await editor.analyze(shop.dir, picked)).scopes.every((s) => !s.available)).toBe(true);
      await expect(editor.apply(shop.dir, picked, "neon", "instance")).rejects.toThrow(/프로젝트 안에 없습니다/);
    }
  });

  it("없는 스타일은 한국어 오류를 낸다", async () => {
    await expect(editor.apply(shop.dir, secondary(), "없음", "all")).rejects.toThrow(/스타일을 찾을 수 없습니다/);
  });
});

describe("서식 유지", () => {
  it("탭과 CRLF, 작은따옴표를 쓰는 파일도 바뀐 줄만 달라진다", async () => {
    const text = shop.read(BUTTON).replaceAll('"', "'").replace(/^ +/gm, "\t").replaceAll("\n", "\r\n");
    shop.write(BUTTON, text);
    await editor.apply(shop.dir, shop.pick([BUTTON, "<button type={type}"], [PAGE, `<Button variant="secondary"`]), "keycap", "instance");
    const after = shop.read(BUTTON);
    const { removed, added } = changedLines(text, after);
    expect(removed.every((line) => /ButtonVariant =|^\t'|^\t\w+: '/.test(line))).toBe(true);
    expect(added.every((line) => line.endsWith("\r"))).toBe(true);
    expect(after).toMatch(/\r\n\tkeycap: '[^']+',\r\n\};/);
    expect(after.replaceAll("\r\n", "")).not.toContain("\n");
    expect(shop.typeErrors()).toEqual([]);
  });

  it("쉼표 없이 끝난 표와 여러 줄 유니언, 한 줄 표에도 맞춰 넣는다", async () => {
    swap(BUTTON, `"primary" | "secondary" | "ghost" | "danger";`, `\n  | "primary"\n  | "secondary"\n  | "ghost"\n  | "danger";`);
    swap(BUTTON, `hover:bg-red-700",\n}`, `hover:bg-red-700" // 위험\n}`);
    await editor.apply(shop.dir, secondary(), "mono", "instance");
    expect(shop.read(BUTTON)).toContain(`  | "danger"\n  | "mono";`);
    expect(shop.read(BUTTON)).toMatch(/hover:bg-red-700", \/\/ 위험\n  mono: "[^"]+"\n\};/);
    expect(shop.typeErrors()).toEqual([]);
  });
});

describe("쓴 자리에 덧붙인 className", () => {
  it("이 버튼만 바꿀 때 모양 클래스는 걷어 내고 배치 클래스는 남긴다", async () => {
    swap(PAGE, `<Button variant="secondary">`, `<Button variant="secondary" className="mt-2 rounded-full px-9">`);
    await editor.apply(shop.dir, secondary(), "brutal", "instance");
    expect(shop.read(PAGE)).toContain(`<Button variant="brutal" className="mt-2">`);
  });

  it("모양 클래스뿐이면 속성째 지운다", async () => {
    swap(PAGE, `<Button variant="secondary">`, `<Button variant="secondary" className="px-9">`);
    await editor.apply(shop.dir, secondary(), "brutal", "instance");
    expect(shop.read(PAGE)).toContain(`<Button variant="brutal">둘러보기`);
  });
});

describe("다른 구조", () => {
  const files = (button: string, page: string) => {
    shop = new Workspace({ "src/button.tsx": button, "app/page.tsx": page });
  };

  it("forwardRef와 interface, props에서 꺼낸 종류, 기본 내보내기를 따라간다", async () => {
    files(
      `import { forwardRef } from "react";
const STYLES = { solid: "bg-black text-white", plain: "text-black" } as const;
export interface Props { kind?: keyof typeof STYLES; children?: string }
const Button = forwardRef<HTMLButtonElement, Props>((props, ref) => {
  const { kind = "solid", ...rest } = props;
  return <button ref={ref} className={["rounded px-4", STYLES[kind]].join(" ")} {...rest} />;
});
export default Button;
`,
      `import Cta from "@/button";\nexport default function Page() {\n  return <Cta kind="plain">가</Cta>;\n}\n`,
    );
    const picked = shop.pick(["src/button.tsx", "<button ref"], [PAGE, "<Cta"]);
    expect(await editor.analyze(shop.dir, picked)).toMatchObject({ componentName: "Button", currentVariant: "plain" });
    await editor.apply(shop.dir, picked, "capsule", "instance");
    expect(shop.read(PAGE)).toContain(`<Cta kind="capsule">`);
    expect(shop.read("src/button.tsx")).toMatch(/plain: "rounded px-4 text-black", capsule: "[^"]+" \} as const/);
    expect(shop.typeErrors()).toEqual([]);
  });

  it("종류 구분이 없는 공용 버튼은 모든 버튼만 바꿀 수 있다", async () => {
    files(
      `import type { ComponentProps } from "react";\nexport const Button = (props: ComponentProps<"button">) => <button className="inline-flex rounded bg-black px-4" {...props} />;\n`,
      `import { Button } from "@/button";\nexport default function Page() {\n  return <><Button>가</Button><Button>나</Button></>;\n}\n`,
    );
    const picked = shop.pick(["src/button.tsx", "<button"], [PAGE, "<Button>가"]);
    const { scopes } = await editor.analyze(shop.dir, picked);
    expect(scopes.map((s) => s.available)).toEqual([false, false, true]);
    expect(scopes[2]!.usageCount).toBe(2);
    await editor.apply(shop.dir, picked, "capsule", "all");
    expect(shop.read("src/button.tsx")).toContain(`className="inline-flex ${getStyle("capsule")!.className}"`);
  });

  it("이름공간 import를 따라가고, 식 안의 공용 문자열이 비어도 구분 공백을 지킨다", async () => {
    files(
      `const V = { primary: "bg-black", ghost: "bg-white" };
export function Button({ variant = "primary", ...p }: { variant?: keyof typeof V; children: string }) {
  return <button className={"px-2 " + V[variant]} {...p} />;
}
`,
      `import * as UI from "@/button";\nexport default () => <main><UI.Button variant="ghost">가</UI.Button><UI.Button>나</UI.Button></main>;\n`,
    );
    const picked = shop.pick(["src/button.tsx", "<button"], [PAGE, `<UI.Button variant`]);
    expect((await editor.analyze(shop.dir, picked)).scopes.map((s) => s.usageCount)).toEqual([1, 1, 2]);
    for (const scope of ["instance", "variant", "all"] as const) {
      await editor.apply(shop.dir, picked, "neon", scope);
      const variant = scope === "instance" ? "neon" : "ghost";
      const rendered = shop.run("src/button.tsx").Button({ variant }).props.className;
      expect(sorted(rendered), scope).toEqual(sorted(getStyle("neon")!.className));
      expect(shop.typeErrors()).toEqual([]);
      await editor.undo(shop.dir);
    }
  });

  it("크기 표가 따로 있으면 글자 크기와 여백은 크기 표에 맡긴다", async () => {
    files(
      `import { twMerge } from "tailwind-merge";
type Tone = "a" | "danger";
const TONE: Record<Tone, string> = { a: "bg-black text-white", danger: "bg-red-600 text-white" };
const SIZE = { sm: "px-2 py-1 text-xs", md: "px-4 py-2 text-sm" };
export function Button({ tone = "a", size = "md", className }: { tone?: Tone; size?: keyof typeof SIZE; className?: string }) {
  return <button className={twMerge("inline-flex rounded font-bold", TONE[tone], SIZE[size], className)} />;
}
`,
      `import { Button } from "@/button";\nexport default () => <main><Button size="sm" /><Button tone="danger" /></main>;\n`,
    );
    const picked = shop.pick(["src/button.tsx", "<button"], [PAGE, `<Button size`]);
    const render = (props: object) => shop.run("src/button.tsx").Button(props).props.className;
    const danger = render({ tone: "danger" });
    await editor.apply(shop.dir, picked, "brutal", "all");
    expect(sorted(render({ tone: "danger" }))).toEqual(sorted(danger));
    const wanted = getStyle("brutal")!.className.replace("px-6 py-3 text-base ", "");
    expect(sorted(render({ tone: "a", size: "sm" }))).toEqual(sorted(`inline-flex px-2 py-1 text-xs ${wanted}`));
  });

  it("정사각형 아이콘 버튼에는 여백을 넣지 않는다", async () => {
    files(`export {};\n`, `export default function Page() {\n  return <div><button className="size-9 rounded bg-black p-0">+</button></div>;\n}\n`);
    await editor.apply(shop.dir, shop.pick([PAGE, "<button"]), "capsule", "instance");
    const className = /className="([^"]*)"/.exec(shop.read(PAGE))![1]!;
    expect(sorted(className)).toEqual(sorted(`size-9 p-0 ${getStyle("capsule")!.className.replace("px-8 py-3 ", "")}`));
  });

  it("className이 없는 버튼에는 새로 넣는다", async () => {
    files(`export {};\n`, `export default function Page() {\n  return <div><button type="button">+</button></div>;\n}\n`);
    await editor.apply(shop.dir, shop.pick([PAGE, "<button"]), "mono", "instance");
    expect(shop.read(PAGE)).toContain(`<button className="${getStyle("mono")!.className}" type="button">`);
  });
});

describe("추측하지 않고 거절하는 경우", () => {
  const refuse = async (picked: Parameters<typeof editor.analyze>[1], expected: boolean[], reason: RegExp) => {
    const before = shop.snapshot();
    const { scopes } = await editor.analyze(shop.dir, picked);
    expect(scopes.map((s) => s.available)).toEqual(expected);
    for (const { scope, available, reason: text } of scopes) {
      if (available) continue;
      await expect(editor.apply(shop.dir, picked, "neon", scope)).rejects.toThrow(text);
    }
    expect(scopes.filter((s) => !s.available).map((s) => s.reason).join("\n")).toMatch(reason);
    expect(shop.snapshot()).toEqual(before);
  };
  const withPage = (attributes: string) => {
    swap(PAGE, `<Button variant="secondary">`, `<Button ${attributes}>`);
    return shop.pick(HOST, [PAGE, `<Button ${attributes}`]);
  };

  it("종류가 조건식이다", () => refuse(withPage(`variant={Math.random() > 0.5 ? "primary" : "ghost"}`), [false, false, true], /조건이나 변수/));
  it("펼친 props가 종류를 덮을 수 있다", () => refuse(withPage(`variant="ghost" {...{}}`), [false, false, true], /조건이나 변수/));
  it("덧붙인 className이 변수다", () => refuse(withPage(`variant="ghost" className={String(1)}`), [false, true, true], /덧붙인 className/));

  it("직접 쓴 버튼의 className이 조건식이다", async () => {
    shop.write("src/x.tsx", `export const X = ({ on }: { on: boolean }) => <div><button className={on ? "bg-black" : "bg-white"}>가</button></div>;\n`);
    await refuse(shop.pick(["src/x.tsx", "<button"]), [false, false, false], /조건에 따라/);
  });
  it("클래스 이름을 조각으로 이어 붙인다", async () => {
    shop.write("src/x.tsx", `const C = "red";\nexport const X = () => <div><button className={\`px-2 bg-\${C}-500\`}>가</button></div>;\n`);
    await refuse(shop.pick(["src/x.tsx", "<button"]), [false, false, false], /조각으로/);
  });
  it("클래스를 만드는 함수가 여러 갈래로 끝난다", async () => {
    shop.write("src/x.tsx", `const cls = (v: string) => { if (v) return "px-2"; return "px-4"; };\nexport const X = () => <div><button className={cls("a")}>가</button></div>;\n`);
    await refuse(shop.pick(["src/x.tsx", "<button"]), [false, false, false], /하나로 정할 수 없습니다/);
  });
  it("모양을 알 수 없는 외부 컴포넌트다", async () => {
    shop.write("src/x.tsx", `import { Kit } from "kit";\nexport const X = () => <div><Kit className="px-2">가</Kit></div>;\n`);
    await refuse(shop.pick(null, ["src/x.tsx", "<Kit"]), [false, false, false], /외부 패키지/);
  });
  it("표를 다른 컴포넌트가 BASE 없이 쓴다", async () => {
    shop.write(BUTTON, shop.read(BUTTON) + `\nexport const Chip = ({ variant }: { variant: ButtonVariant }) => <span className={VARIANT[variant]} />;\n`);
    await refuse(secondary(), [false, false, false], /다르게 조합/);
  });
  it("Tailwind가 아닌 클래스가 섞여 있다", async () => {
    shop.write("src/x.tsx", `export const X = () => <div><button className="btn-primary px-2">가</button></div>;\n`);
    await refuse(shop.pick(["src/x.tsx", "<button"]), [false, false, false], /btn-primary/);
  });
  it("BASE를 다른 곳에서도 쓴다", async () => {
    shop.write(BUTTON, shop.read(BUTTON) + `\nexport const LINK = BASE + " underline";\n`);
    await refuse(secondary(), [false, false, false], /다른 곳에서도/);
  });
  it("모든 종류를 요구하는 다른 표가 있다", async () => {
    shop.write("src/icons.ts", `import type { ButtonVariant } from "./ui/button";\nexport const ICON: Record<ButtonVariant, string> = { primary: "a", secondary: "b", ghost: "c", danger: "d" };\n`);
    await refuse(secondary(), [false, true, true], /src\/icons\.ts/);
  });
  it("코드에서 요소를 찾을 수 없다", async () => {
    const picked = secondary();
    picked.chain[0]!.location!.line = 1;
    await refuse(picked, [false, false, false], /새로 고친/);
  });
});
