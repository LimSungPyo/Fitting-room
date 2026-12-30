import { expect, it } from "vitest";
import { findInTemplate, resolveVue } from "../src/vue";

const SOURCE = `<template>
  <div>
    <a v-if="x">하나</a>
    <button v-else>둘</button>
    <Card><template #foot><button>셋</button></template></Card>
  </div>
</template>
`;
const root = { items: ["e:div"], index: 0, key: null, slot: null };
const level = (items: string[], index: number, key: number | null = null, slot: string | null = null) => ({ items, index, key, slot });

it("화면의 구조를 템플릿과 맞춰 줄과 칸을 찾는다", () => {
  expect(findInTemplate(SOURCE, [root, level(["e:button", "x"], 0, 1)])).toMatchObject({ line: 4, column: 5 });
  expect(findInTemplate(SOURCE, [root, level(["e:a", "x"], 1), level(["e:button"], 0, null, "_foot")])).toMatchObject({ line: 5, column: 27 });
});

it("구조가 어긋나면 위치를 주지 않는다", () => {
  expect(findInTemplate(SOURCE, [root, level(["e:button"], 0, 1)])).toBeNull();
  expect(findInTemplate(SOURCE, [root, level(["e:button", "x"], 1), level(["e:button"], 0, null, "_head")])).toBeNull();
  expect(findInTemplate("<template><div></template>", [root])).toBeNull();
});

it("컨테이너 경로를 프로젝트 경로로 바꾸고, 밖의 파일은 읽지 않는다", async () => {
  const stack = (file: string) => `vue:${JSON.stringify({ file, levels: [root] })}`;
  const read = async (file: string) => (file === "src/A.vue" ? SOURCE : null);
  const mappings = [{ container: "/app", project: "." }];
  expect(await resolveVue(stack("/app/src/A.vue"), mappings, read)).toEqual({ type: "found", location: { file: "src/A.vue", line: 2, column: 3 } });
  expect(await resolveVue(stack("/other/src/A.vue"), mappings, read)).toEqual({ type: "failed" });
  expect(await resolveVue(stack("/app/node_modules/x/A.vue"), mappings, read)).toEqual({ type: "library" });
});
