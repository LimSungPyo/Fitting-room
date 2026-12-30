import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { definitions } from "../src/styles.ts";
import { toCss } from "./to-css.ts";

// 이름을 조합해 만든 클래스는 Tailwind가 소스에서 찾지 못한다. 앱의 미리보기는 여기 적힌 className을 읽는다
const all = Object.fromEntries(await Promise.all(definitions.map(async ({ id, className }) => [id, { className, rules: await toCss(className) }] as const)));
writeFileSync(join(import.meta.dirname, "../src/css.generated.json"), `${JSON.stringify(all, null, 1)}\n`);
