export interface Frame {
  name: string;
  url: string;
  line: number;
  column: number;
}

/** React가 남긴 스택에서 JSX를 만든 코드의 프레임만 안쪽부터 돌려준다 */
export function parseStack(stack: string): Frame[] {
  const frames: Frame[] = [];
  for (const text of stack.split("\n")) {
    const match = /^\s*at (?:(.*?) \()?(.*?):(\d+):(\d+)\)?$/.exec(text);
    if (!match) continue;
    const name = match[1] ?? "<anonymous>";
    if (/react[-_]stack[-_]bottom[-_]frame/.test(name)) break;
    frames.push({ name, url: match[2]!, line: Number(match[3]), column: Number(match[4]) });
  }
  // 첫 프레임은 언제나 jsx()나 createElement() 자신이다
  return frames.slice(1).filter((frame) => !frame.url.endsWith("<anonymous>"));
}

export const frameKey = (frame: Frame) => `${frame.url}:${frame.line}:${frame.column}`;
