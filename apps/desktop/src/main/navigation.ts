/** 대상 화면이 옮겨 가도 되는 주소인지. blob:은 origin이 같아 보이므로 프로토콜도 함께 본다. */
export function isAllowedNavigation(url: string, projectUrl: string): boolean {
  try {
    const next = new URL(url);
    return /^https?:$/.test(next.protocol) && next.origin === new URL(projectUrl).origin;
  } catch {
    return false;
  }
}
