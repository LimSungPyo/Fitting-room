import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "test/e2e",
  timeout: 60_000,
  workers: 4,
  reporter: "list",
  projects: [
    { name: "parallel", testIgnore: "focus.spec.ts", fullyParallel: true },
    // 창이 여러 개면 운영체제 포커스를 서로 뺏으므로, 포커스를 보는 테스트는 나머지가 끝난 뒤 하나씩 돌린다.
    { name: "focus", testMatch: "focus.spec.ts", dependencies: ["parallel"] },
  ],
  use: { actionTimeout: 5_000 },
});
