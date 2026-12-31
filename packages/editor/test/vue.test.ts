import { parse } from "@vue/compiler-dom";
import { describe, expect, it } from "vitest";
import { createEditor } from "../src/index";
import { changedLines, Workspace } from "./helpers";

const VIEW = "src/views/BoardView.vue";
const BUTTON = "src/components/BaseButton.vue";
const HOST = '<button type="button"';
const wide = { rect: { x: 0, y: 0, width: 90, height: 36 }, text: "버튼" };

function shop() {
  const project = new Workspace("vue");
  const editor = createEditor();
  const pick = (...chain: [string, string][]) => ({ ...project.pick(...chain), ...wide });
  return { project, editor, pick, shared: (snippet: string) => pick([BUTTON, HOST], [VIEW, snippet]) };
}
const style = (text: string) => /<style scoped>[\s\S]*<\/style>/.exec(text)![0];

describe("Vue: 태그에 바로 적은 버튼", () => {
  it("class를 붙이고 같은 파일의 scoped CSS에 모양을 적는다", async () => {
    const { project, editor, pick } = shop();
    const before = project.read(VIEW);
    const picked = pick([VIEW, '<button class="board-button">새로']);
    const analysis = await editor.analyze(project.dir, picked);
    expect(analysis.scopes.map((s) => [s.scope, s.available, s.usageCount])).toEqual([["instance", true, 1], ["variant", false, 0], ["all", true, 2]]);

    const { files } = await editor.apply(project.dir, picked, "neon", "instance");
    expect(files.map((f) => f.file)).toEqual([VIEW]);
    const after = project.read(VIEW);
    expect(after).toContain('<button class="board-button fr-neon">새로고침</button>');
    expect(style(after)).toMatch(/\.fr-neon:not\(#fr\) \{[^}]*color: #/);
    expect(changedLines(before, after).removed).toHaveLength(1);

    // 다른 스타일로 바꾸면 앞의 것은 남지 않는다
    await editor.apply(project.dir, picked, "clay", "instance");
    expect(project.read(VIEW)).not.toContain("neon");
    expect(project.read(VIEW)).toContain('class="board-button fr-clay"');
    await editor.undo(project.dir);
    await editor.undo(project.dir);
    expect(project.read(VIEW)).toBe(before);
  });

  it("같은 모양 전부, 라이브러리 태그, class 없는 태그", async () => {
    const { project, editor, pick } = shop();
    await editor.apply(project.dir, pick([VIEW, '<button class="board-button">새로']), "neon", "all");
    expect(project.read(VIEW).match(/class="board-button fr-neon"/g)).toHaveLength(2);
    await editor.apply(project.dir, pick(["src/App.vue", "<RouterLink "]), "mono", "instance");
    expect(project.read("src/App.vue")).toContain('<RouterLink class="board-button fr-mono" to="/help">');
    project.write("src/New.vue", "<template>\r\n  <button>저장</button>\r\n</template>\r\n");
    await editor.apply(project.dir, pick(["src/New.vue", "<button>"]), "mono", "instance");
    const text = project.read("src/New.vue");
    expect(text).toContain('<button class="fr-mono">저장</button>');
    expect(text.replaceAll("\r\n", "")).not.toContain("\n");
    expect(text).toContain("<style scoped>");
    await editor.undo(project.dir);
    expect(project.read("src/New.vue")).toBe("<template>\r\n  <button>저장</button>\r\n</template>\r\n");
  });

  it("아이콘 버튼은 여백과 크기를 건드리지 않는다", async () => {
    const { project, editor, pick } = shop();
    const picked = { ...pick([VIEW, '<button class="icon"']), text: "⚙", rect: { x: 0, y: 0, width: 32, height: 32 } };
    await editor.apply(project.dir, picked, "neon", "instance");
    expect(project.read(VIEW)).toContain('class="icon fr-neon-fit"');
    expect(style(project.read(VIEW))).not.toMatch(/fr-neon-fit[^}]*(padding|height|font-size)/);
  });
});

describe("Vue: 공용 버튼 컴포넌트", () => {
  it("쓴 곳과 종류를 센다", async () => {
    const { project, editor, shared } = shop();
    const analysis = await editor.analyze(project.dir, shared('<BaseButton variant="outline">내보내기'));
    expect(analysis).toMatchObject({ componentName: "BaseButton", currentVariant: "outline", usage: { file: VIEW } });
    expect(analysis.scopes.map((s) => [s.available, s.usageCount])).toEqual([[true, 1], [true, 3], [true, 4]]);
    expect((await editor.analyze(project.dir, shared("<BaseButton>글쓰기"))).currentVariant).toBe("primary");
  });

  it("이 버튼만: 쓴 자리에만 붙인다", async () => {
    const { project, editor, shared } = shop();
    const { files } = await editor.apply(project.dir, shared('<BaseButton variant="outline">내보내기'), "neon", "instance");
    expect(files.map((f) => f.file)).toEqual([VIEW]);
    expect(project.read(VIEW)).toContain('<BaseButton class="fr-neon-this" variant="outline">내보내기</BaseButton>');
    expect(style(project.read(VIEW))).toContain(".fr-neon-this:not(#fr):not(#fr):not(#fr) {");
  });

  it("같은 종류 전부: 종류를 조건으로 붙이고, 다시 바꾸면 갈아 끼운다", async () => {
    const { project, editor, shared } = shop();
    const picked = shared('<BaseButton variant="outline">내보내기');
    const before = project.snapshot();
    await editor.apply(project.dir, picked, "neon", "instance");
    await editor.apply(project.dir, picked, "clay", "variant");
    // 하나만 바꿔 둔 것이 새로 고른 범위를 가리지 않는다
    expect(project.read(VIEW)).toBe(before[VIEW]);
    expect(project.read(BUTTON)).toContain(":class=\"[`base-button--${variant}`, { 'fr-clay-kind': variant === 'outline' }]\"");
    await editor.apply(project.dir, picked, "mono", "variant");
    expect(project.read(BUTTON)).toContain(":class=\"[`base-button--${variant}`, { 'fr-mono-kind': variant === 'outline' }]\"");
    expect(project.read(BUTTON)).not.toContain("clay");
    await editor.apply(project.dir, shared("<BaseButton>글쓰기"), "neon", "variant");
    expect(project.read(BUTTON)).toContain("{ 'fr-mono-kind': variant === 'outline' }, { 'fr-neon-kind': variant === 'primary' }]");
    for (let i = 0; i < 4; i++) await editor.undo(project.dir);
    expect(project.snapshot()).toEqual(before);
  });

  it("전부: 위험 버튼은 빼고, 종류별로 붙인 것을 대신한다", async () => {
    const { project, editor, shared } = shop();
    const picked = shared("<BaseButton>글쓰기");
    await editor.apply(project.dir, picked, "clay", "variant");
    await editor.apply(project.dir, picked, "neon", "all");
    const text = project.read(BUTTON);
    expect(text).toContain(":class=\"[`base-button--${variant}`, { 'fr-neon': variant !== 'danger' }]\"");
    expect(text).not.toContain("clay");
    expect(parse(text, { parseMode: "sfc" }).children.length).toBeGreaterThan(2);
  });

  it("맨 바깥이 아니거나 class를 받지 않으면 이 버튼만 바꾸기를 막는다", async () => {
    const { project, editor, shared } = shop();
    project.write(BUTTON, project.read(BUTTON).replace("type Variant", "defineOptions({ inheritAttrs: false });\ntype Variant"));
    const { scopes } = await editor.analyze(project.dir, shared("<BaseButton>글쓰기"));
    expect(scopes.map((s) => s.available)).toEqual([false, true, true]);
    expect(scopes[0]!.reason).toContain("inheritAttrs");
  });

  it("위치를 모르면 고치지 않는다", async () => {
    const { project, editor } = shop();
    const picked = { ...project.pick(null, [VIEW, "<BaseButton>글쓰기"]), ...wide };
    const { scopes } = await editor.analyze(project.dir, picked);
    expect(scopes.every((s) => !s.available)).toBe(true);
    await expect(editor.apply(project.dir, picked, "neon", "all")).rejects.toThrow("찾지 못했습니다");
  });

  it("options 방식과 scss도 읽는다", async () => {
    const { project, editor, shared } = shop();
    project.write(BUTTON, `<template>\n  <button type="button" :class="['b', kind]"><slot /></button>\n</template>\n\n<script>\nexport default {\n  props: { kind: { type: String, default: "plain" }, size: String },\n};\n</script>\n\n<style lang="scss" scoped>\n.b { &:hover { color: red; } }\n</style>\n`);
    await editor.apply(project.dir, shared("<BaseButton>글쓰기"), "neon", "variant");
    const text = project.read(BUTTON);
    expect(text).toContain(":class=\"[['b', kind], { 'fr-neon-kind-fit': kind === 'plain' }]\"");
    expect(text.indexOf(".fr-neon-kind-fit")).toBeGreaterThan(text.indexOf('<style lang="scss"'));
  });
});
