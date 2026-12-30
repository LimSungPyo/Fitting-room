import { describe, expect, it } from "vitest";
import { toProjectPath } from "../src/paths";

const mappings = [
  { container: "/app/app", project: "app" },
  { container: "/app/src", project: "src" },
];
const project = (file: string) => ({ type: "project", file });

describe("컨테이너 경로 변환", () => {
  it("file 주소를 프로젝트 상대 경로로 바꾼다", () => {
    expect(toProjectPath("file:///app/src/ui/button.tsx", mappings)).toEqual(project("src/ui/button.tsx"));
  });

  it("인코딩된 폴더 이름을 되돌린다", () => {
    expect(toProjectPath("file:///app/app/%5Bslug%5D/%EC%83%81%ED%92%88.tsx", mappings)).toEqual(project("app/[slug]/상품.tsx"));
  });

  it("상대 경로는 개발 서버 폴더를 기준으로 푼다", () => {
    expect(toProjectPath("app/page.tsx", mappings, "/app")).toEqual(project("app/page.tsx"));
    expect(toProjectPath("app/page.tsx", mappings)).toEqual(project("app/page.tsx"));
  });

  it("app 폴더 전체를 연결했을 때 app/page.tsx의 app을 지우지 않는다", () => {
    const whole = [{ container: "/app", project: "." }];
    expect(toProjectPath("app/page.tsx", whole)).toEqual(project("app/page.tsx"));
    expect(toProjectPath("file:///app/app/page.tsx", whole)).toEqual(project("app/page.tsx"));
  });

  it("가장 구체적인 대응을 쓴다", () => {
    const nested = [{ container: "/work", project: "" }, { container: "/work/ui", project: "packages/ui/src" }];
    expect(toProjectPath("/work/ui/button.tsx", nested)).toEqual(project("packages/ui/src/button.tsx"));
    expect(toProjectPath("/work/uikit/a.tsx", nested)).toEqual(project("uikit/a.tsx"));
  });

  it("webpack, turbopack, Vite 이름을 읽는다", () => {
    expect(toProjectPath("webpack-internal:///(app-pages-browser)/./src/ui/button.tsx", mappings)).toEqual(project("src/ui/button.tsx"));
    expect(toProjectPath("webpack://_N_E/./src/ui/button.tsx?1a2b", mappings)).toEqual(project("src/ui/button.tsx"));
    expect(toProjectPath("turbopack:///[project]/src/ui/button.tsx", mappings)).toEqual(project("src/ui/button.tsx"));
    expect(toProjectPath("http://localhost:5173/src/ui/button.tsx?t=1", mappings)).toEqual(project("src/ui/button.tsx"));
    expect(toProjectPath("http://localhost:5173/@fs/app/src/a.tsx", mappings)).toEqual(project("src/a.tsx"));
  });

  it("node_modules와 묶음 도구 코드는 라이브러리로 본다", () => {
    expect(toProjectPath("file:///app/node_modules/next/src/client/link.tsx", mappings)).toEqual({ type: "library" });
    expect(toProjectPath("../node_modules/react/index.js", mappings)).toEqual({ type: "library" });
    expect(toProjectPath("turbopack:///[turbopack]/browser/runtime.ts", mappings)).toEqual({ type: "library" });
  });

  it("대응 밖으로 나가는 경로는 돌려주지 않는다", () => {
    expect(toProjectPath("file:///etc/passwd", mappings)).toEqual({ type: "outside" });
    expect(toProjectPath("file:///app/src/../../etc/passwd", mappings)).toEqual({ type: "outside" });
    expect(toProjectPath("../../etc/passwd", mappings, "/app")).toEqual({ type: "outside" });
    expect(toProjectPath("src/a.tsx", [])).toEqual({ type: "outside" });
  });
});
