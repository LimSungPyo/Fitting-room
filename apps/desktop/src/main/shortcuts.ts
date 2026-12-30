import type { CommandId } from "../shared/ipc";

export interface KeyInput {
  type: string;
  key: string;
  code: string;
  control: boolean;
  meta: boolean;
  shift: boolean;
  alt: boolean;
}

const BINDINGS: { letter: string; shift: boolean; command: CommandId }[] = [
  { letter: "o", shift: false, command: "open-folder" },
  { letter: "c", shift: true, command: "toggle-select" },
  { letter: "z", shift: false, command: "undo" },
  { letter: "z", shift: true, command: "redo" },
  { letter: "p", shift: true, command: "palette" },
  { letter: "b", shift: false, command: "toggle-left" },
  { letter: "j", shift: false, command: "toggle-bottom" },
  { letter: "r", shift: false, command: "reload" },
];

/** 한글 입력 중에는 key가 "ㅐ"처럼 오므로 그때는 자판 위치(code)로 판단한다. */
function letterOf(input: KeyInput): string {
  if (/^[a-z]$/i.test(input.key)) return input.key.toLowerCase();
  return /^Key([A-Z])$/.exec(input.code)?.[1]?.toLowerCase() ?? "";
}

export function commandForInput(input: KeyInput, platform: string): CommandId | null {
  if (input.type !== "keyDown" || input.alt) return null;
  if (input.key === "F6" && !input.meta && !input.control) return "focus-next";
  const primary = platform === "darwin" ? input.meta && !input.control : input.control && !input.meta;
  if (!primary) return null;
  const letter = letterOf(input);
  return BINDINGS.find((item) => item.letter === letter && item.shift === input.shift)?.command ?? null;
}
