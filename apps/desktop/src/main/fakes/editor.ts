import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { EditResult, Editor, PickedElement, SourceLocation } from "@fitting-room/contract";
import { BUTTON_FILE, PAGE_FILE, readButtons } from "./project";
import { fakeStyles } from "./styles";

const FILES = [BUTTON_FILE, PAGE_FILE];
type Snapshot = Record<string, string>;
type Files = EditResult["files"];

const usageAt = (line: number): SourceLocation => ({ file: PAGE_FILE, line, column: 7 });

const snapshot = (dir: string): Snapshot =>
  Object.fromEntries(FILES.map((file) => [file, readFileSync(join(dir, file), "utf8")]));

const difference = (before: Snapshot, after: Snapshot): Files =>
  FILES.filter((file) => before[file] !== after[file]).map((file) => ({
    file,
    before: before[file]!,
    after: after[file]!,
  }));

export function createFakeEditor(): Editor {
  const histories = new Map<string, { states: Snapshot[]; index: number }>();

  const historyOf = (dir: string) => {
    let history = histories.get(dir);
    if (!history) {
      history = { states: [snapshot(dir)], index: 0 };
      histories.set(dir, history);
    }
    return history;
  };
  const move = (dir: string, offset: number): EditResult | null => {
    const history = historyOf(dir);
    const before = history.states[history.index]!;
    const after = history.states[history.index + offset];
    if (!after) return null;
    history.index += offset;
    for (const file of FILES) writeFileSync(join(dir, file), after[file]!);
    return { editId: `edit-${history.index}`, files: difference(before, after) };
  };
  const find = (dir: string, picked: PickedElement) => {
    const buttons = readButtons(dir);
    const line = (picked.chain[1] ?? picked.chain[0])?.location?.line;
    return { buttons, current: buttons.find((button) => button.line === line) };
  };

  return {
    async analyze(dir, picked) {
      historyOf(dir);
      const { buttons, current } = find(dir, picked);
      if (!current) {
        const reason = "버튼이 아니라서 바꿀 수 있는 스타일이 없습니다.";
        return {
          componentName: null,
          definition: picked.chain[0]?.location ?? null,
          usage: null,
          currentVariant: null,
          scopes: (["instance", "variant", "all"] as const).map((scope) => ({
            scope,
            available: false,
            reason,
            usageCount: 0,
            usages: [],
          })),
        };
      }
      const shared = current.variant !== null;
      const same = buttons.filter((button) => button.variant === current.variant);
      const all = shared ? buttons.filter((button) => button.variant && button.variant !== "danger") : same;
      const toUsages = (items: typeof buttons) => ({
        usageCount: items.length,
        usages: items.map((item) => usageAt(item.line)),
      });
      return {
        componentName: shared ? "Button" : null,
        definition: shared ? picked.chain[0]!.location : usageAt(current.line),
        usage: usageAt(current.line),
        currentVariant: current.variant,
        scopes: [
          { scope: "instance", available: true, ...toUsages([current]) },
          shared
            ? { scope: "variant", available: true, ...toUsages(same) }
            : {
                scope: "variant",
                available: false,
                reason: "공용 버튼을 쓰지 않고 직접 만든 버튼이라 같은 종류를 알 수 없습니다.",
                usageCount: 0,
                usages: [],
              },
          { scope: "all", available: true, ...toUsages(all) },
        ],
      };
    },

    async apply(dir, picked, styleId, scope) {
      const history = historyOf(dir);
      const { current } = find(dir, picked);
      const style = fakeStyles.find((item) => item.id === styleId);
      if (!current || !style) throw new Error("바꿀 버튼을 코드에서 찾지 못했습니다.");
      const next = { ...history.states[history.index]! };
      const editLine = (line: number, change: (text: string) => string) => {
        next[PAGE_FILE] = next[PAGE_FILE]!.split("\n")
          .map((text, index) => (index + 1 === line ? change(text) : text))
          .join("\n");
      };
      const setVariant = (name: string) => {
        next[BUTTON_FILE] = next[BUTTON_FILE]!.replace(
          new RegExp(`^( {2}"?${name}"?: )"[^"]*",$`, "m"),
          `$1"${style.className}",`,
        );
      };
      if (current.variant === null) {
        editLine(current.line, (text) => text.replace(/className="[^"]*"/, `className="${style.className}"`));
      } else if (scope === "instance") {
        if (!next[BUTTON_FILE]!.includes(`  "${styleId}": `)) {
          next[BUTTON_FILE] = next[BUTTON_FILE]!.replace(/\n};/, `\n  "${styleId}": "${style.className}",\n};`);
        }
        editLine(current.line, (text) => text.replace(/variant="[^"]*"/, `variant="${styleId}"`));
      } else if (scope === "variant") {
        setVariant(current.variant);
      } else {
        for (const name of ["primary", "secondary"]) setVariant(name);
      }
      history.states = [...history.states.slice(0, history.index + 1), next];
      return move(dir, 1)!;
    },

    adjust: () => Promise.reject(new Error("가짜 편집기는 세부 조절을 하지 않습니다.")),
    undo: async (dir) => move(dir, -1),
    redo: async (dir) => move(dir, 1),
    async changes(dir) {
      const history = historyOf(dir);
      return difference(history.states[0]!, history.states[history.index]!);
    },
    async edits(dir) {
      const { states, index } = historyOf(dir);
      return states.slice(0, index).map((state, step) => ({ editId: `edit-${step + 1}`, files: difference(state, states[step + 1]!) }));
    },
    async revert(dir, edits) {
      const files = edits.toReversed().flatMap((edit) => edit.files);
      for (const { file, before } of files) writeFileSync(join(dir, file), before);
      return files;
    },
    async forget(dir) {
      histories.delete(dir);
    },
  };
}
