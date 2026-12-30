import { defineConfig } from "vitest/config";

// 이미지 빌드가 겹치면 캐시의 주인을 가릴 수 없어 캐시 정리를 확인하지 못한다
export default defineConfig({
  test: {
    include: ["test/docker/*.test.ts"],
    fileParallelism: false,
    testTimeout: 300_000,
    hookTimeout: 120_000,
  },
});
