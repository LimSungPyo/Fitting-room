import { styles } from "@fitting-room/catalog";
import type { Editor, StyleItem } from "@fitting-room/contract";
import { createEditor } from "@fitting-room/editor";
import { createPicker } from "@fitting-room/picker";
import type { Picker, PickerOptions } from "@fitting-room/picker";
import { createRunner } from "@fitting-room/runner";
import type { FittingRunner } from "@fitting-room/runner";
import { app } from "electron";
import { createFakeEditor } from "./fakes/editor";
import { createFakePicker } from "./fakes/picker";
import { createFakeRunner } from "./fakes/runner";
import { fakeStyles } from "./fakes/styles";

export type { Picker, PickerOptions };

export interface Services {
  runner: FittingRunner;
  editor: Editor;
  styles: StyleItem[];
  createPicker(options: PickerOptions): Picker;
}

export function createServices(): Services {
  // 아래 환경 변수는 E2E 전용이다. 배포한 앱에서는 듣지 않는다.
  const env = app.isPackaged ? {} : process.env;
  const fakes = new Set((env["FITTING_ROOM_FAKES"] ?? "").split(","));
  const dataDir = env["FITTING_ROOM_DATA_DIR"];
  return {
    runner: fakes.has("runner") ? createFakeRunner() : createRunner(dataDir ? { dataDir } : {}),
    createPicker: fakes.has("picker") ? createFakePicker : createPicker,
    ...(fakes.has("editor")
      ? { editor: createFakeEditor(), styles: fakeStyles }
      : { editor: createEditor(), styles }),
  };
}
