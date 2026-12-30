import { getStyle, styles } from "@fitting-room/catalog";
import { beforeEach, describe, expect, it } from "vitest";
import { createEditor } from "../src/index";
import { sorted, Workspace } from "./helpers";

const BUTTON = `import * as React from "react"
import { cva, type VariantProps } from "class-variance-authority"
import { cn } from "@/lib/utils"

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-md text-sm font-medium whitespace-nowrap transition-all outline-none focus-visible:ring-[3px] disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/90",
        destructive: "bg-destructive text-white hover:bg-destructive/90", // 위험
        outline: "border bg-background shadow-xs hover:bg-accent",
      },
      size: {
        default: "h-9 px-4 py-2 has-[>svg]:px-3",
        sm: "h-8 gap-1.5 rounded-md px-3",
        icon: "size-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

function Button({
  className,
  variant = "default",
  size = "default",
  ...props
}: React.ComponentProps<"button"> & VariantProps<typeof buttonVariants>) {
  return (
    <button
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  )
}

export { Button, buttonVariants }
`;
const PAGE = `import { Button as Action, buttonVariants } from "@/components"

export default function Page() {
  return (
    <main>
      <Action>기본</Action>
      <Action variant="outline" size="sm">외곽선</Action>
      <Action variant="destructive">삭제</Action>
      <a className={buttonVariants({ variant: "outline" })}>링크</a>
      <a className={buttonVariants({ size: "sm" })}>작은 링크</a>
      <a className={buttonVariants()}>빈 링크</a>
    </main>
  )
}
`;

const FILE = "src/components/button.tsx";
let app: Workspace;
let editor: ReturnType<typeof createEditor>;
beforeEach(() => {
  app = new Workspace({
    "src/lib/utils.ts": `export function cn(...inputs: (string | undefined)[]) {\n  return inputs.filter(Boolean).join(" ")\n}\n`,
    [FILE]: BUTTON,
    "src/components/index.ts": `export * from "./button"\n`,
    "app/page.tsx": PAGE,
  });
  editor = createEditor();
});

const pick = (snippet: string) => app.pick([FILE, "<button\n"], ["app/page.tsx", snippet]);
const classOf = (options: object) => sorted(app.run(FILE).buttonVariants(options));
const all = () =>
  Object.fromEntries(["default", "destructive", "outline"].flatMap((variant) => ["default", "sm", "icon"].map((size) => [`${variant}/${size}`, classOf({ variant, size })])));

describe("cva", () => {
  it("이름을 바꾼 import와 재수출을 지나 사용처를 찾는다", async () => {
    const result = await editor.analyze(app.dir, pick(`<Action variant="outline"`));
    expect(result).toMatchObject({ componentName: "Button", currentVariant: "outline" });
    expect(result.scopes.map((s) => [s.available, s.usageCount])).toEqual([[true, 1], [true, 2], [true, 5]]);
  });

  it.each(styles.map((s) => s.id))("%s를 새 종류로 더하면 크기 축과 다른 종류는 그대로다", async (id) => {
    const before = all();
    await editor.apply(app.dir, pick("<Action>기본"), id, "instance");
    expect(all()).toEqual(before);
    expect(app.read("app/page.tsx")).toBe(PAGE.replace("<Action>기본", `<Action variant="${id}">기본`));
    expect(app.typeErrors()).toEqual([]);

    const classes = classOf({ variant: id, size: "default" });
    // 여백과 높이는 size가 정하므로 스타일 쪽 값은 넣지 않는다
    expect(classes.filter((t) => /^(p[xy]?|h)-/.test(t))).toEqual(["h-9", "px-4", "py-2"]);
    const style = sorted(getStyle(id)!.className);
    for (const token of ["font-medium", "outline-none", "bg-primary"]) if (!style.includes(token)) expect(classes).not.toContain(token);
    expect(style.filter((t) => !classes.includes(t) && !/^(p[xy]?-|rounded)/.test(t))).toEqual([]);
    expect(classes).toContain("aria-invalid:border-destructive");
  });

  it("줄 끝 주석과 쉼표를 지키며 항목을 더한다", async () => {
    await editor.apply(app.dir, pick(`<Action variant="outline"`), "neon", "instance");
    expect(app.read(FILE)).toMatch(/hover:bg-destructive\/90", \/\/ 위험\n/);
    expect(app.read(FILE)).toMatch(/hover:bg-accent",\n        neon: "[^"]+",\n      \},\n      size: \{/);
  });

  it("같은 종류 전부와 모든 버튼에서도 destructive는 그대로다", async () => {
    const before = all();
    await editor.apply(app.dir, pick(`<Action variant="outline"`), "capsule", "variant");
    const middle = all();
    for (const key of Object.keys(before)) if (!key.startsWith("outline")) expect(middle[key], key).toEqual(before[key]);
    expect(middle["outline/default"]).toContain("bg-emerald-800");
    await editor.apply(app.dir, pick(`<Action variant="outline"`), "brutal", "all");
    const after = all();
    for (const size of ["default", "sm", "icon"]) expect(after[`destructive/${size}`]).toEqual(before[`destructive/${size}`]);
    expect(after["default/default"]).toEqual(after["outline/default"]);
    expect(app.typeErrors()).toEqual([]);
  });

  it.each([
    [`<a className={buttonVariants({ variant: "outline" })}`, `buttonVariants({ variant: "clay" })`],
    [`<a className={buttonVariants({ size: "sm" })}`, `buttonVariants({ variant: "clay", size: "sm" })`],
    [`<a className={buttonVariants()}`, `buttonVariants({ variant: "clay" })`],
  ])("함수로 쓴 %s에 종류를 넣는다", async (snippet, expected) => {
    await editor.apply(app.dir, app.pick(["app/page.tsx", snippet]), "clay", "instance");
    expect(app.read("app/page.tsx")).toContain(expected);
    expect(app.typeErrors()).toEqual([]);
  });

  it("asChild와 Slot으로 감싼 링크는 바깥 Button의 종류를 바꾼다", async () => {
    app.write(FILE, BUTTON.replace("  ...props\n}: React", "  asChild = false,\n  ...props\n}: { asChild?: boolean } & React").replace("  return (\n    <button", `  const Comp = asChild ? "span" : "button"\n  return (\n    <Comp`));
    app.write("app/page.tsx", PAGE.replace("<Action>기본</Action>", `<Action asChild><a href="/">감쌈</a></Action>`));
    const picked = app.pick(["app/page.tsx", `<a href="/"`]);
    expect(await editor.analyze(app.dir, picked)).toMatchObject({ componentName: "Button", currentVariant: "default" });
    await editor.apply(app.dir, picked, "neon", "instance");
    expect(app.read("app/page.tsx")).toContain(`<Action variant="neon" asChild><a href="/">감쌈`);
  });

  it("해당 종류에만 붙는 조합 클래스가 있으면 거절한다", async () => {
    app.write(FILE, BUTTON.replace("    defaultVariants: {", `    compoundVariants: [{ variant: "outline", size: "sm", className: "border-2" }],\n    defaultVariants: {`));
    const { scopes } = await editor.analyze(app.dir, pick(`<Action variant="outline"`));
    expect(scopes.map((s) => s.available)).toEqual([true, false, false]);
    expect(scopes[1]!.reason).toMatch(/조합 클래스/);
  });
});
