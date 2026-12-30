import type {
  Editor,
  PickedElement,
  Runner,
  Session,
  SourceLocation,
  StyleItem,
} from "@fitting-room/contract";
import { styles } from "@fitting-room/catalog";
import { createEditor } from "@fitting-room/editor";
import { app } from "electron";
import { createFakeServices } from "./fakes";
import { createFakePicker } from "./fakes/picker";
import { createFakeRunner } from "./fakes/runner";

export interface Picker {
  /** 사용자가 고를 때까지 기다린다. 취소하면 null */
  pick(): Promise<PickedElement | null>;
  cancel(): Promise<void>;
  highlight(locations: SourceLocation[]): Promise<void>;
  clearHighlight(): Promise<void>;
  /** 화면 좌표(CSS px)에 있는 요소를 고른 것과 같은 결과를 돌려준다 */
  identify(point: { x: number; y: number }): Promise<PickedElement | null>;
}

export interface PickerOptions {
  evaluate: (code: string) => Promise<unknown>;
  url: string;
  pathMappings: Session["pathMappings"];
}

export interface Services {
  runner: Runner;
  editor: Editor;
  styles: StyleItem[];
  createPicker(options: PickerOptions): Picker;
}

/** 앱의 나머지는 이 파일의 타입만 안다. 실제 runner·picker가 준비되면 이 함수만 바꾼다. */
export function createServices(): Services {
  // E2E 전용이다. 배포한 앱에서는 환경 변수로 가짜를 켤 수 없다.
  if (!app.isPackaged && process.env["FITTING_ROOM_FAKES"] === "all") return createFakeServices();
  return {
    runner: createFakeRunner(),
    createPicker: createFakePicker,
    editor: createEditor(),
    styles,
  };
}
