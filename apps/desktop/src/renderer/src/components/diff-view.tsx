import type { FileChange } from "@shared/ipc";
// 한국어 문구는 편집기 모듈이 읽히기 전에 먼저 들어와 있어야 한다.
import "monaco-editor/nls/lang/ko";
import * as monaco from "monaco-editor/editor/editor.api";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import "monaco-editor/features/codicon/register";
import "monaco-editor/features/diffEditor/register";
import "monaco-editor/languages/definitions/css/register";
import "monaco-editor/languages/definitions/html/register";
import "monaco-editor/languages/definitions/javascript/register";
import "monaco-editor/languages/definitions/typescript/register";
import { useEffect, useRef } from "react";

monaco.languages.register({ id: "html", extensions: [".vue"] });

self.MonacoEnvironment = { getWorker: () => new EditorWorker() };

const darkQuery = matchMedia("(prefers-color-scheme: dark)");
const applyTheme = () => monaco.editor.setTheme(darkQuery.matches ? "app-dark" : "app-light");

monaco.editor.defineTheme("app-dark", {
  base: "vs-dark",
  inherit: true,
  rules: [],
  colors: {
    "editor.background": "#1f2123",
    "editorGutter.background": "#1f2123",
    // 기본값은 줄 전체가 추가됐을 때 글자가 묻힐 만큼 진하다.
    "diffEditor.insertedLineBackground": "#7cc28f1a",
    "diffEditor.insertedTextBackground": "#7cc28f26",
    "diffEditor.removedLineBackground": "#f0938b1a",
    "diffEditor.removedTextBackground": "#f0938b26",
  },
});
monaco.editor.defineTheme("app-light", { base: "vs", inherit: true, rules: [], colors: {} });
applyTheme();
darkQuery.addEventListener("change", applyTheme);

export default function DiffView({ change }: { change: FileChange }) {
  const container = useRef<HTMLDivElement>(null);
  const editor = useRef<monaco.editor.IStandaloneDiffEditor>(null);

  useEffect(() => {
    const instance = monaco.editor.createDiffEditor(container.current!, {
      ariaLabel: "코드 변경 비교",
      automaticLayout: true,
      fontSize: 12,
      hideUnchangedRegions: { enabled: true, contextLineCount: 2, minimumLineCount: 3 },
      lineHeight: 19,
      minimap: { enabled: false },
      originalEditable: false,
      readOnly: true,
      renderOverviewRuler: false,
      scrollBeyondLastLine: false,
      // Tab을 편집기가 삼키면 키보드로 빠져나올 수 없다.
      tabFocusMode: true,
      wordWrap: "on",
    });
    editor.current = instance;
    let revealed: monaco.editor.ITextModel | undefined;
    instance.onDidUpdateDiff(() => {
      const modified = instance.getModel()?.modified;
      const line = instance.getLineChanges()?.[0]?.modifiedStartLineNumber;
      if (!line || modified === revealed) return;
      revealed = modified;
      instance.getModifiedEditor().revealLineNearTop(Math.max(1, line));
    });
    return () => {
      const model = instance.getModel();
      instance.dispose();
      model?.original.dispose();
      model?.modified.dispose();
    };
  }, []);

  useEffect(() => {
    const instance = editor.current!;
    const previous = instance.getModel();
    const modelFor = (side: "before" | "after") =>
      monaco.editor.createModel(change[side], undefined, monaco.Uri.from({ scheme: side, path: `/${change.file}` }));
    instance.setModel(null);
    previous?.original.dispose();
    previous?.modified.dispose();
    instance.setModel({ original: modelFor("before"), modified: modelFor("after") });
  }, [change]);

  return <div ref={container} className="h-full" />;
}
