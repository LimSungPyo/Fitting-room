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
  await expect(inspector.getByRole("button", { name: "Claude" })).toHaveCount(0);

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

test("Claude는 켜야만 쓰고, 문장에 맞는 스타일만 남긴다", async ({ app }) => {
  const command = join(app.root, "claude");
  const reply = JSON.stringify({ is_error: false, structured_output: { ids: ["pill-amber", "press-3d"], reason: "지금보다 둥근 것부터 골랐습니다." } });
  writeFileSync(command, `#!/bin/sh\nif [ "$1" = "--version" ]; then echo 2.1.0; exit; fi\ncat > /dev/null\nsleep 1\necho '${reply}'\n`);
  chmodSync(command, 0o755);
  await app.launch();
  await app.openProject(app.createProject("shop"));
  const { inspector, page } = app;
  await app.pick("둘러보기");
  const rows = inspector.getByRole("button", { name: / 적용$/ });

  await inspector.getByRole("button", { name: "Claude", exact: true }).click({ timeout: 40_000 });
  await expect(inspector.getByRole("group", { name: "Claude로 찾기" })).toContainText("프로젝트 코드는 보내지 않습니다");
  await app.screenshot("19-claude-consent");
  await inspector.getByRole("button", { name: "켜기" }).click();

  await inspector.getByRole("textbox", { name: "스타일 이름이나 원하는 느낌" }).fill("조금 더 모서리가 둥그런 스타일");
  await page.keyboard.press("Enter");
  await expect(inspector.getByText("Claude가 찾고 있습니다…")).toBeVisible();
  await expect(inspector.getByText("지금보다 둥근 것부터 골랐습니다.")).toBeVisible();
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toHaveAccessibleName("알약 적용");
  await app.screenshot("20-claude-found");
  await inspector.getByRole("button", { name: "Claude 결과 지우기" }).click();
  await inspector.getByRole("button", { name: "조건 지우기" }).click();
  await expect(rows).toHaveCount(3);
  await inspector.getByRole("button", { name: "Claude로 찾기 끄기" }).click();
  await expect(inspector.getByRole("button", { name: "Claude", exact: true })).toBeVisible();
});
