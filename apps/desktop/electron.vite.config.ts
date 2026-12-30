import { resolve } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "electron-vite";

// 워크스페이스 패키지는 TypeScript 원본을 그대로 내보내므로 외부 모듈로 두지 않고 함께 묶는다.
const workspacePackages = ["contract", "catalog", "runner", "picker", "editor"].map(
  (name) => `@fitting-room/${name}`,
);

export default defineConfig({
  main: {
    build: {
      externalizeDeps: { exclude: workspacePackages },
      rollupOptions: { input: resolve("src/main/index.ts") },
    },
  },
  preload: {
    build: {
      externalizeDeps: { exclude: workspacePackages },
      rollupOptions: {
        input: resolve("src/preload/index.ts"),
        // sandbox를 켠 preload는 CommonJS만 읽을 수 있다.
        output: { format: "cjs", entryFileNames: "index.cjs" },
      },
    },
  },
  renderer: {
    root: "src/renderer",
    resolve: { alias: { "@": resolve("src/renderer/src"), "@shared": resolve("src/shared") } },
    plugins: [react(), tailwindcss()],
    server: { host: "127.0.0.1" },
    build: { rollupOptions: { input: resolve("src/renderer/index.html") } },
  },
});
