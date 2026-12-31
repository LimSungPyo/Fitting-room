import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import type { PickedElement, SourceLocation } from "@fitting-room/contract";
import ts from "typescript";
import { afterAll } from "vitest";

const require = createRequire(import.meta.url);
const SAMPLE = path.resolve(import.meta.dirname, "../../../examples/sample-shop");
const VUE_SAMPLE = path.resolve(import.meta.dirname, "../../../examples/sample-vue");
const created: string[] = [];
afterAll(() => created.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

const libraries = new Map<string, ts.SourceFile | undefined>();

const packageDir = (name: string) => path.resolve(import.meta.dirname, "../node_modules", name);

export function readSample(): Record<string, string> {
  return Object.fromEntries(["src/ui/button.tsx", "app/page.tsx", "src/sections/cart.tsx"].map((file) => [file, readFileSync(path.join(SAMPLE, file), "utf8")]));
}

export class Workspace {
  readonly dir = realpathSync(mkdtempSync(path.join(tmpdir(), "fitting-room-editor-")));

  constructor(files: Record<string, string> | "sample" | "vue") {
    created.push(this.dir);
    if (files === "vue") {
      cpSync(VUE_SAMPLE, this.dir, { recursive: true, filter: (source) => !/node_modules/.test(source) });
      return;
    }
    if (files === "sample") {
      cpSync(SAMPLE, this.dir, { recursive: true, filter: (source) => !/node_modules|\.next/.test(source) });
    } else {
      this.write("tsconfig.json", readFileSync(path.join(SAMPLE, "tsconfig.json"), "utf8"));
      for (const [file, text] of Object.entries(files)) this.write(file, text);
    }
    // 타입 검사에 필요한 것만 연결한다. next는 무거워서 쓰는 모양만 적어 둔다
    mkdirSync(path.join(this.dir, "node_modules/@types"), { recursive: true });
    symlinkSync(realpathSync(packageDir("@types/react")), path.join(this.dir, "node_modules/@types/react"));
    symlinkSync(realpathSync(packageDir("class-variance-authority")), path.join(this.dir, "node_modules/class-variance-authority"));
    this.write(
      "next-env.d.ts",
      `declare module "*.css";
declare module "next/link" {
  import type { ComponentProps } from "react";
  export default function Link(props: ComponentProps<"a"> & { href: string }): React.JSX.Element;
}
`,
    );
  }

  write(file: string, text: string): void {
    mkdirSync(path.dirname(path.join(this.dir, file)), { recursive: true });
    writeFileSync(path.join(this.dir, file), text);
  }

  read(file: string): string {
    return readFileSync(path.join(this.dir, file), "utf8");
  }

  snapshot(): Record<string, string> {
    const files = readdirSync(this.dir, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile() && !e.parentPath.includes("node_modules"))
      .map((e) => path.relative(this.dir, path.join(e.parentPath, e.name)));
    return Object.fromEntries(files.sort().map((file) => [file, this.read(file)]));
  }

  /** snippet이 시작하는 자리의 위치 */
  at(file: string, snippet: string): SourceLocation {
    const text = this.read(file);
    const offset = text.indexOf(snippet);
    if (offset < 0 || text.indexOf(snippet, offset + 1) >= 0) throw new Error(`${file}에서 하나로 정해지지 않는 조각: ${snippet}`);
    const lines = text.slice(0, offset).split("\n");
    return { file, line: lines.length, column: lines.at(-1)!.length + 1 };
  }

  /** 안쪽부터 바깥쪽 순서로 [파일, 조각]을 받는다. null은 외부 패키지 */
  pick(...chain: ([string, string] | null)[]): PickedElement {
    return {
      tag: "button", text: "", className: "", rect: { x: 0, y: 0, width: 1, height: 1 }, kind: "button", confidence: 1,
      chain: chain.map((link) => ({ name: "", location: link && this.at(...link) })),
    };
  }

  typeErrors(): string[] {
    const configPath = path.join(this.dir, "tsconfig.json");
    const config = ts.parseJsonConfigFileContent(ts.readConfigFile(configPath, ts.sys.readFile).config, ts.sys, this.dir);
    const options = { ...config.options, incremental: false, types: ["react"] };
    const host = ts.createCompilerHost(options);
    const load = host.getSourceFile.bind(host);
    host.getSourceFile = (file, ...rest) => {
      // 임시 폴더의 소스는 매번 새로 읽고, 바뀌지 않는 라이브러리 선언만 다시 쓴다
      if (file.startsWith(this.dir)) return load(file, ...rest);
      if (!libraries.has(file)) libraries.set(file, load(file, ...rest));
      return libraries.get(file);
    };
    const program = ts.createProgram(config.fileNames, options, host);
    return ts.getPreEmitDiagnostics(program).map((d) => `${d.file && path.relative(this.dir, d.file.fileName)}: ${ts.flattenDiagnosticMessageText(d.messageText, "\n")}`);
  }

  /** 편집기의 해석을 거치지 않고 모듈을 실제로 실행한다 */
  run(file: string): any {
    const code = ts.transpileModule(this.read(file), {
      fileName: file,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
    }).outputText;
    const module = { exports: {} };
    const jsx = (type: unknown, props: unknown) => ({ type, props });
    const load = (name: string) => {
      if (name === "react/jsx-runtime") return { jsx, jsxs: jsx };
      if (name === "react") return {};
      return name.startsWith("@/") ? this.run(`src/${name.slice(2)}.ts`) : require(name);
    };
    new Function("module", "exports", "require", code)(module, module.exports, load);
    return module.exports;
  }
}

export const sorted = (className: string): string[] => [...new Set(className.split(/\s+/).filter(Boolean))].sort();

/** 바뀐 줄을 빼면 앞뒤 줄이 바이트 단위로 같은지 보려고, 양쪽에서 바뀐 줄만 돌려준다 */
export function changedLines(before: string, after: string): { removed: string[]; added: string[] } {
  const a = before.split("\n");
  const b = after.split("\n");
  const table = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--) table[i]![j] = a[i] === b[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
  const removed: string[] = [];
  const added: string[] = [];
  let [i, j] = [0, 0];
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) (i++, j++);
    else if (j >= b.length || (i < a.length && table[i + 1]![j]! >= table[i]![j + 1]!)) removed.push(a[i++]!);
    else added.push(b[j++]!);
  }
  return { removed, added };
}
