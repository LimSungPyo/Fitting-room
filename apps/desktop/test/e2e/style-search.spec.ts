import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "./app";

const MOD = process.platform === "darwin" ? "meta" : "control";

test("조건과 이름으로 스타일을 거르고, 글을 고치는 동안에는 코드를 되돌리지 않는다", async ({ app }) => {
  await app.launch();
  await app.openProject(app.createProject("shop"));
  const { inspector, page } = app;
  await app.pick("둘러보기");
  const rows = inspector.getByRole("button", { name: / 적용$/ });
  await expect(rows).toHaveCount(3);
  await expect(inspector.getByRole("switch")).toHaveCount(0);

  // 가짜 요소의 모서리는 6px이다.
  await inspector.getByRole("button", { name: "더 둥글게" }).click();
  await expect(rows).toHaveCount(2);
  await inspector.getByRole("button", { name: "더 각지게" }).click();
  await expect(rows).toHaveCount(1);
  await expect(inspector.getByRole("button", { name: "더 둥글게" })).toHaveAttribute("aria-pressed", "false");
  await inspector.getByRole("button", { name: "조건 지우기" }).click();
  await inspector.getByRole("button", { name: "노랑" }).click();
  await expect(rows).toHaveCount(1);
  await inspector.getByRole("button", { name: "조건 지우기" }).click();

  await app.applyStyle("알약");
  await expect(page.getByRole("button", { name: "되돌리기" })).toBeEnabled();
  const input = inspector.getByRole("textbox", { name: "스타일 이름" });
  await input.click();
  await page.keyboard.type("외곽");
  await expect(rows).toHaveCount(1);
  await app.press("app", "z", [MOD]);
  await expect(input).not.toHaveValue("외곽");
  await expect(page.getByRole("button", { name: "되돌리기" })).toBeEnabled();
  await expect.poll(() => app.inTarget("document.querySelectorAll('.rounded-full').length")).toBeGreaterThan(0);
  expect(app.consoleErrors).toEqual([]);
});

test("에이전트를 켜야만 문장으로 찾고, 설정에서 ChatGPT로 바꾸면 다시 알린다", async ({ app }) => {
  const picked = (reason: string) => ({ ids: ["pill-amber", "press-3d"], reason });
  const install = (name: string, reply: unknown) => {
    const command = join(app.root, name);
    writeFileSync(command, `#!/bin/sh\nif [ "$1" = "--version" ]; then echo 2.1.0; exit; fi\ncat > /dev/null\nsleep 1\necho '${JSON.stringify(reply)}'\n`);
    chmodSync(command, 0o755);
  };
  install("claude", { is_error: false, structured_output: picked("지금보다 둥근 것부터 골랐습니다.") });
  await app.launch();
  await app.openProject(app.createProject("shop"));
  const { inspector, page } = app;
  await app.pick("둘러보기");
  const rows = inspector.getByRole("button", { name: / 적용$/ });
  const claude = inspector.getByRole("switch", { name: "Claude로 찾기" });

  await expect(claude).toHaveAttribute("aria-checked", "false", { timeout: 40_000 });
  await claude.click();
  await expect(inspector.getByRole("group", { name: "Claude로 찾기 안내" })).toContainText("Anthropic에 전송");
  await app.screenshot("19-claude-consent");
  await inspector.getByRole("button", { name: "켜기" }).click();
  await expect(claude).toHaveAttribute("aria-checked", "true");

  const input = inspector.getByRole("textbox", { name: "원하는 느낌" });
  await input.fill("조금 더 모서리가 둥그런 스타일");
  // 문장을 쓰는 동안 이름으로 걸러 목록이 비면 안 된다.
  await expect(rows).toHaveCount(3);
  await page.keyboard.press("Enter");
  await expect(inspector.getByText("Claude가 찾고 있습니다…")).toBeVisible();
  await expect(inspector.getByText("지금보다 둥근 것부터 골랐습니다.")).toBeVisible();
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toHaveAccessibleName("알약 적용");
  await app.screenshot("20-claude-found");

  // 앱을 켜 둔 채 설치해도 설정을 열면 알아본다.
  install("codex", picked("각진 것을 뺐습니다."));
  await page.getByRole("button", { name: "설정", exact: true }).click();
  const chatgpt = page.getByRole("radio", { name: "ChatGPT" });
  await expect(page.getByRole("radio", { name: "Claude" })).toBeChecked();
  await expect(chatgpt).toBeEnabled();
  await chatgpt.click();
  await expect(chatgpt).toBeChecked();
  await app.screenshot("25-settings");
  await page.getByRole("button", { name: "설정 닫기" }).click();

  await expect(inspector.getByRole("group", { name: "ChatGPT로 찾기 안내" })).toContainText("OpenAI에 전송");
  await expect(rows).toHaveCount(3);
  await inspector.getByRole("button", { name: "켜기" }).click();
  await input.fill("둥근 것");
  await page.keyboard.press("Enter");
  await expect(inspector.getByText("각진 것을 뺐습니다.")).toBeVisible();
  await inspector.getByRole("switch", { name: "ChatGPT로 찾기" }).click();
  await expect(rows).toHaveCount(3);
  await expect(inspector.getByRole("textbox", { name: "스타일 이름" })).toBeVisible();
  expect(app.consoleErrors).toEqual([]);
});
