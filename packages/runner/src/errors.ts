/** message는 사용자에게 그대로 보여 줄 수 있는 한국어 문장이다. 원래 명령의 출력은 detail에 둔다 */
export class RunnerError extends Error {
  readonly detail: string | undefined;
  constructor(message: string, detail?: string) {
    super(message);
    this.name = "RunnerError";
    this.detail = detail;
  }
}

/** 취소는 실패와 구분할 수 있게 표준 AbortError로 알린다 */
export const cancelled = (note = "") => new DOMException(`여는 도중에 닫아서 취소했습니다.${note}`, "AbortError");
