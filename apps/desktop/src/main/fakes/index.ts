import type { Services } from "../services";
import { createFakeEditor } from "./editor";
import { createFakePicker } from "./picker";
import { createFakeRunner } from "./runner";
import { fakeStyles } from "./styles";

/** 실제 runner·picker·editor·catalog가 들어오기 전까지 화면을 돌려 보기 위한 가짜 구현. */
export function createFakeServices(): Services {
  return {
    runner: createFakeRunner(),
    editor: createFakeEditor(),
    styles: fakeStyles,
    createPicker: createFakePicker,
  };
}
