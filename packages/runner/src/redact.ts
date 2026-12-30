const SENSITIVE_KEY = /secret|token|key|passw|pwd|credential|auth|dsn|private|_url$|_uri$/i;

/** 빌드·컨테이너 로그에 비밀값이 섞여 나올 때 가린다 */
export class Redactor {
  #values = new Set<string>();

  addEntries(entries: Record<string, unknown> | undefined): void {
    for (const [key, raw] of Object.entries(entries ?? {})) {
      // compose config는 $를 $$로 바꿔 내보낸다
      const value = String(raw ?? "").replaceAll("$$", "$");
      if (SENSITIVE_KEY.test(key) && value.length >= 4) this.#values.add(value);
    }
  }

  addEnvFile(text: string): void {
    for (const line of text.split(/\r?\n/)) {
      const match = /^\s*(?:export\s+)?([\w.-]+)\s*=\s*(.*?)\s*$/.exec(line);
      if (match) this.addEntries({ [match[1]!]: match[2]!.replace(/^(['"])(.*)\1$/, "$2") });
    }
  }

  apply(text: string): string {
    let result = text;
    for (const value of [...this.#values].sort((a, b) => b.length - a.length)) result = result.replaceAll(value, "***");
    return result;
  }
}
