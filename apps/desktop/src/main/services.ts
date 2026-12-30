import type {
  Editor,
  PickedElement,
  Runner,
  Session,
  SourceLocation,
  StyleItem,
} from "@fitting-room/contract";
import { createFakeServices } from "./fakes";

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

/** 실제 구현이 준비되면 이 함수만 바꾼다. 앱의 나머지는 이 파일의 타입만 안다. */
export function createServices(): Services {
  return createFakeServices();
}
