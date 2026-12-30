const SENSITIVE_KEY = /secret|token|key|passw|pwd|credential|auth|dsn|private|_url$|_uri$/i;

/** 개발 서버 로그에 비밀값이 섞여 나올 때 가린다 */
export class Redactor {
  #values = new Set<string>();

  addEnvFile(text: string): void {
    for (const line of text.split(/\r?\n/)) {
      const match = /^\s*(?:export\s+)?([\w.-]+)\s*=\s*(.*?)\s*$/.exec(line);
      const value = match?.[2]!.replace(/^(['"])(.*)\1$/, "$2");
      if (match && value && value.length >= 4 && SENSITIVE_KEY.test(match[1]!)) this.#values.add(value);
    }
  }

  apply(text: string): string {
    let result = text;
    for (const value of [...this.#values].sort((a, b) => b.length - a.length)) result = result.replaceAll(value, "***");
    return result;
  }
}
