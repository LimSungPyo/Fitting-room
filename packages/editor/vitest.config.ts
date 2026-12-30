import { defineConfig } from "vitest/config";

// 타입 검사기를 실제로 돌리는 테스트가 있어 컴퓨터가 바쁘면 기본값 5초를 넘긴다
export default defineConfig({ test: { testTimeout: 30_000 } });
