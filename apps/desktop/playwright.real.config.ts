import { defineConfig } from "@playwright/test";

// 가짜 없이 npm install부터 개발 서버까지 다 돌려 느려서 test:e2e와 나눈다.
export default defineConfig({
  testDir: "test/real",
  timeout: 180_000,
  fullyParallel: true,
  workers: 2,
  reporter: "list",
  use: { actionTimeout: 5_000 },
});
