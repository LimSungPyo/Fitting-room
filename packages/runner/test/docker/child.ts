// 강제 종료를 시험하려고 따로 띄우는 앱 프로세스
import { createRunner } from "../../src/index";
import { PORTS } from "./port-range";

const [, , dataDir, projectDir] = process.argv;
const runner = createRunner({ dataDir: dataDir!, portRange: PORTS });
const session = await runner.open(projectDir!, (event) => {
  if (event.type === "phase") console.log(`phase ${event.phase}`);
});
console.log(`session ${JSON.stringify(session)}`);
setInterval(() => {}, 1_000);
