import { defineConfig } from "@playwright/test";

// 이미지 빌드가 겹치면 캐시의 주인을 가릴 수 없으므로 하나씩만 돌린다.
export default defineConfig({
  testDir: "test/docker",
  timeout: 400_000,
  workers: 1,
  reporter: "list",
  use: { actionTimeout: 10_000 },
});
