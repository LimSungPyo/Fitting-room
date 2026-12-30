import { defineConfig } from "@playwright/test";

// 샘플을 npm install하고 Next 개발 서버를 띄우느라 느려서 test:e2e와 나눈다.
export default defineConfig({
  testDir: "test/next",
  timeout: 180_000,
  workers: 1,
  reporter: "list",
  use: { actionTimeout: 5_000 },
});
