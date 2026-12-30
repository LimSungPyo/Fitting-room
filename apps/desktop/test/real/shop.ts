import { execFile } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";

const SAMPLE = join(import.meta.dirname, "../../../../examples/sample-shop");

const VUE_SAMPLE = join(import.meta.dirname, "../../../../examples/sample-vue");

export async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const probe = createServer().listen(0, () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });
}

function write(dir: string, files: Record<string, string>): void {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
}

/** Next와 Vite 화면이 함께 든 모노레포. 개발 서버가 보는 맨 위 폴더와 프론트엔드 폴더가 다르다 */
export async function createMonorepo(root: string, { install = true } = {}): Promise<{ dir: string; next: string; vite: string; ports: { next: number; vite: number } }> {
  const dir = join(root, "repo");
  const [next, vite] = [join(dir, "apps/next"), join(dir, "apps/vite")];
  const ports = { next: await freePort(), vite: await freePort() };
  const filter = (path: string) => !["node_modules", ".next", "package-lock.json"].includes(basename(path));
  cpSync(SAMPLE, next, { recursive: true, filter });
  const manifest = JSON.parse(readFileSync(join(next, "package.json"), "utf8"));
  write(dir, {
    ".git/HEAD": "ref: refs/heads/main\n",
    "package.json": JSON.stringify({ name: "mono", private: true, workspaces: ["apps/*"] }),
    "package-lock.json": '{"lockfileVersion":3,"packages":{}}',
  });
  write(next, { "package.json": JSON.stringify({ ...manifest, name: "next-shop", scripts: { dev: `next dev -p ${ports.next}` } }) });

  cpSync(join(SAMPLE, "src"), join(vite, "src"), { recursive: true });
  cpSync(join(SAMPLE, "app/globals.css"), join(vite, "src/globals.css"));
  write(vite, {
    "package.json": JSON.stringify({
      name: "vite-shop", private: true, type: "module", scripts: { dev: `vite --port ${ports.vite}` },
      dependencies: { react: manifest.dependencies.react, "react-dom": manifest.dependencies["react-dom"] },
      devDependencies: { vite: "^8.4.6", "@vitejs/plugin-react": "^6.4.0", "@tailwindcss/vite": "^4.3.5", tailwindcss: "^4.3.5" },
    }),
    "index.html": '<div id="root"></div><script type="module" src="/src/main.tsx"></script>',
    "tsconfig.json": '{ "compilerOptions": { "jsx": "react-jsx", "module": "esnext", "moduleResolution": "bundler", "paths": { "@/*": ["./src/*"] } } }',
    "vite.config.ts": `import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
export default defineConfig({ plugins: [react(), tailwindcss()], resolve: { alias: { "@": import.meta.dirname + "/src" } } });
`,
    "src/main.tsx": 'import { createRoot } from "react-dom/client";\nimport "./globals.css";\nimport { App } from "./app";\n\ncreateRoot(document.getElementById("root")!).render(<App />);\n',
    "src/app.tsx": `import { Cart } from "@/sections/cart";
import { Button } from "@/ui/button";

export function App() {
  return (
    <main>
      <h1>오늘의 원두</h1>
      <Button>주문하기</Button>
      <Button variant="secondary">둘러보기</Button>
      <Cart />
    </main>
  );
}
`,
  });
  if (install) await promisify(execFile)("npm", ["install", "--no-audit", "--no-fund"], { cwd: dir });
  return { dir, next, vite, ports };
}

/** Tailwind 없이 scoped CSS를 쓰는 Vue 화면. 위치 찾기를 시험하려고 까다로운 모양을 더한다 */
export async function createVueShop(root: string): Promise<{ dir: string; port: number }> {
  const dir = join(root, "vue-shop");
  const port = await freePort();
  cpSync(VUE_SAMPLE, dir, { recursive: true, filter: (path) => basename(path) !== "node_modules" });
  const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  write(dir, {
    ".git/HEAD": "ref: refs/heads/main\n",
    "package.json": JSON.stringify({ ...manifest, scripts: { dev: `vite --port ${port}` } }),
    "src/components/PassThrough.vue": "<template>\n  <BaseCard title=\"안쪽\"><slot>\n    <button>기본 내용</button>\n  </slot></BaseCard>\n</template>\n",
    "src/components/PlaceLab.vue": PLACE_LAB,
  });
  const view = join(dir, "src/views/BoardView.vue");
  writeFileSync(
    view,
    readFileSync(view, "utf8")
      .replace('import BaseButton', 'import PlaceLab from "@/components/PlaceLab.vue";\nimport BaseButton')
      .replace("  </main>", "    <PlaceLab />\n  </main>"),
  );
  await promisify(execFile)("npm", ["install", "--no-audit", "--no-fund"], { cwd: dir });
  return { dir, port };
}

/** CSS Modules와 전역 class를 쓰는, Tailwind 없는 React 화면 */
export async function createPlainShop(root: string): Promise<string> {
  const dir = join(root, "plain-shop");
  write(dir, {
    ".git/HEAD": "ref: refs/heads/main\n",
    "package.json": JSON.stringify({
      name: "plain-shop", private: true, type: "module", scripts: { dev: `vite --port ${await freePort()}` },
      dependencies: { react: "^19.3.1", "react-dom": "^19.3.1" },
      devDependencies: { vite: "^8.4.6", "@vitejs/plugin-react": "^6.4.0" },
    }),
    "index.html": '<div id="root"></div><script type="module" src="/src/main.jsx"></script>',
    "vite.config.js": 'import react from "@vitejs/plugin-react";\nexport default { plugins: [react()] };\n',
    "src/main.jsx": 'import { createRoot } from "react-dom/client";\nimport { App } from "./app";\n\ncreateRoot(document.getElementById("root")).render(<App />);\n',
    "src/button.module.css": ".base { padding: 8px 16px; border: 0; }\n.base.main { background: rgb(0, 80, 200); color: white; }\n.base.danger { background: rgb(200, 0, 0); color: white; }\n",
    "src/button.jsx": 'import styles from "./button.module.css";\n\nexport function Button({ variant = "main", className = "", ...props }) {\n  return <button className={`${styles.base} ${styles[variant]} ${className}`} {...props} />;\n}\n',
    "src/app.jsx": `import { Button } from "./button";

export function App() {
  return (
    <main>
      <Button>저장</Button>
      <Button>복사</Button>
      <Button variant="danger">삭제</Button>
      <button className="plain">닫기</button>
    </main>
  );
}
`,
  });
  await promisify(execFile)("npm", ["install", "--no-audit", "--no-fund"], { cwd: dir });
  return dir;
}

// 버튼마다 글자가 하나뿐이라, 글자로 원래 줄을 찾아 견줄 수 있다
const PLACE_LAB = `<script setup lang="ts">
import { KeepAlive, Transition, ref } from "vue";
import PassThrough from "./PassThrough.vue";
const on = ref(true);
const off = ref(false);
</script>

<template>
  <!-- 맨 위 주석 -->
  <div class="lab">
    <button v-if="off">갈래 하나</button>
    <!-- 사이 주석 -->
    <button v-else-if="on">갈래 둘</button>
    <button v-else>갈래 셋</button>
    <template v-if="on">
      <button>묶음 하나</button> 글자 {{ on }}
      <button>묶음 둘</button>
    </template>
    <button v-if="off">나중 갈래 하나</button>
    <button v-else>나중 갈래 둘</button>
    <template v-for="n in 2" :key="n">
      <hr />
      <button :data-n="n">반복 묶음</button>
    </template>
    <button v-for="n in 70" :key="n" v-show="n < 3">긴 반복</button>
    <PassThrough><button @click="off = off">건네준 내용</button></PassThrough>
    <PassThrough />
    <Transition><button v-if="on">전환 안</button></Transition>
    <KeepAlive><PassThrough><em>글</em><button>유지 안</button></PassThrough></KeepAlive>
    <section>
      <p class="a">하나</p>
      <p class="b">둘</p>
      <p class="c">셋</p>
      <p class="d">넷</p>
      <p class="e">다섯 <button class="f">굳은 조각</button></p>
      <p class="g">여섯</p>
    </section>
    <Teleport to="body"><button>옮긴 버튼</button></Teleport>
  </div>
</template>
`;
