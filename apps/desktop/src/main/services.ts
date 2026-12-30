import { styles } from "@fitting-room/catalog";
import type { Editor, Runner, StyleItem } from "@fitting-room/contract";
import { createEditor } from "@fitting-room/editor";
import { createPicker } from "@fitting-room/picker";
import type { Picker, PickerOptions } from "@fitting-room/picker";
import { app } from "electron";
import { createFakeEditor } from "./fakes/editor";
import { createFakePicker } from "./fakes/picker";
import { createFakeRunner } from "./fakes/runner";
import { fakeStyles } from "./fakes/styles";

export type { Picker, PickerOptions };

export interface Services {
  runner: Runner;
  editor: Editor;
  styles: StyleItem[];
  createPicker(options: PickerOptions): Picker;
}

/** 앱의 나머지는 이 파일의 타입만 안다. 실제 runner가 준비되면 이 함수만 바꾼다. */
export function createServices(): Services {
  // E2E 전용이다. 배포한 앱에서는 환경 변수로 가짜를 켤 수 없다.
  const fakes = new Set(app.isPackaged ? [] : (process.env["FITTING_ROOM_FAKES"] ?? "").split(","));
  return {
    runner: createFakeRunner(),
    createPicker: fakes.has("picker") ? createFakePicker : createPicker,
    ...(fakes.has("editor")
      ? { editor: createFakeEditor(), styles: fakeStyles }
      : { editor: createEditor(), styles }),
  };
}
