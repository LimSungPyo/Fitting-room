import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { styles } from "../src/styles.ts";
import { toCss } from "./to-css.ts";

const all = Object.fromEntries(await Promise.all(styles.map(async (style) => [style.id, await toCss(style.className)] as const)));
writeFileSync(join(import.meta.dirname, "../src/css.generated.json"), `${JSON.stringify(all, null, 1)}\n`);
