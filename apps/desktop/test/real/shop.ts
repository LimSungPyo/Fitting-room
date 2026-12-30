import { execFile } from "node:child_process";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { basename, dirname, join } from "node:path";
import { promisify } from "node:util";

const SAMPLE = join(import.meta.dirname, "../../../../examples/sample-shop");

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
