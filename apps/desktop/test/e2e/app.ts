import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { _electron, test as base, expect } from "@playwright/test";
import type { ElectronApplication, Page } from "@playwright/test";

const APP_DIR = join(import.meta.dirname, "../..");
// 실제 runner는 운영체제가 주는 빈 포트를 쓰므로 번호를 가리지 않는다.
const TARGET_URL = /^http:\/\/localhost:\d+\/$/;
/** 지정하면 포장한 앱을 시험한다. Finder에서 켠 것처럼 터미널의 PATH를 주지 않는다. */
const PACKAGED_APP = process.env["FITTING_ROOM_APP"];
const FINDER_ENV = { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", HOME: homedir(), SHELL: userInfo().shell ?? "/bin/zsh", TMPDIR: tmpdir() };
/** 지정하면 주요 상태의 화면을 여기에 남긴다. 저장소에는 넣지 않는다. */
const SCREENS_DIR = process.env["FITTING_ROOM_SCREENS"];

export class TestApp {
  readonly root = realpathSync(mkdtempSync(join(tmpdir(), "fitting-room-e2e-")));
  readonly #events = join(this.root, "events.log");
  electron!: ElectronApplication;
  page!: Page;
  /** 앱 화면의 콘솔 오류. CSP가 막은 것도 여기에 잡힌다 */
  readonly consoleErrors: string[] = [];

  async launch(env: Record<string, string> = {}, theme: "dark" | "light" = "dark"): Promise<void> {
    this.electron = await _electron.launch({
      // 기본값은 밝은 테마로 고정하는 것이라, 앱이 시스템 테마를 따르는지 볼 수 없다.
      colorScheme: null,
      ...(PACKAGED_APP ? { executablePath: PACKAGED_APP } : {}),
      args: [...(PACKAGED_APP ? [] : [APP_DIR]), `--user-data-dir=${join(this.root, "user-data")}`],
      env: {
        ...(PACKAGED_APP ? FINDER_ENV : (process.env as Record<string, string>)),
        FITTING_ROOM_FAKES: "runner,picker,editor",
        // 어떤 시험도 사용자의 ~/.fitting-room을 쓰지 않게 한다.
        FITTING_ROOM_DATA_DIR: join(this.root, "data"),
        FITTING_ROOM_FAKE_EVENTS: this.#events,
        FITTING_ROOM_FAKE_STEP_MS: "250",
        // 시험하는 PC에 깔린 진짜 에이전트를 부르지 않는다.
        FITTING_ROOM_CLAUDE: join(this.root, "claude"),
        FITTING_ROOM_CODEX: join(this.root, "codex"),
        ...env,
      },
    });
    this.page = await this.electron.firstWindow();
    this.page.on("console", (message) => {
      if (message.type() === "error") this.consoleErrors.push(message.text());
    });
    await this.electron.evaluate(({ nativeTheme }, source) => {
      nativeTheme.themeSource = source;
    }, theme);
    await expect(this.page.getByRole("contentinfo")).toBeVisible();
  }

  /** 앱이 정리할 틈 없이 죽은 상황을 만든다. */
  async kill(): Promise<void> {
    const closed = this.electron.waitForEvent("close");
    this.electron.process().kill("SIGKILL");
    await closed;
  }

  get events(): string[] {
    return existsSync(this.#events) ? readFileSync(this.#events, "utf8").trim().split("\n") : [];
  }

  createProject(name: string, frontend = true): string {
    const dir = join(this.root, name);
    mkdirSync(dir);
    if (frontend) writeFileSync(join(dir, "package.json"), "{}\n");
    return dir;
  }

  /** 운영체제 폴더 창은 자동으로 누를 수 없어 고른 결과만 바꿔 끼운다. */
  async stubFolderDialog(dir: string): Promise<void> {
    await this.electron.evaluate(({ dialog }, filePath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
    }, dir);
  }

  async openProject(dir: string): Promise<void> {
    await this.stubFolderDialog(dir);
    await this.page.getByRole("button", { name: /^폴더 열기/ }).click();
    await expect(this.page.getByText("실행 중", { exact: true })).toBeVisible();
    await expect.poll(() => this.inTarget("document.querySelectorAll('button').length").catch(() => 0)).toBe(5);
  }

  /** 대상 화면의 페이지 안에서 코드를 실행한다. */
  inTarget<T>(code: string): Promise<T> {
    return this.electron.evaluate(({ webContents }, [pattern, source]) => {
      const target = webContents.getAllWebContents().find((item) => new RegExp(pattern!).test(item.getURL()));
      if (!target) throw new Error("대상 화면이 없습니다.");
      return target.executeJavaScript(source!);
    }, [TARGET_URL.source, code]) as Promise<T>;
  }

  /** 실제 키 입력처럼 main의 before-input-event를 거쳐 보낸다. */
  async press(where: "app" | "target", keyCode: string, modifiers: ("meta" | "control" | "shift")[] = []): Promise<void> {
    await this.electron.evaluate(({ webContents }, input) => {
      const contents = webContents
        .getAllWebContents()
        .find((item) => new RegExp(input.pattern).test(item.getURL()) === (input.where === "target"))!;
      const { keyCode, modifiers } = input;
      contents.focus();
      contents.sendInputEvent({ type: "keyDown", keyCode, modifiers });
      if (keyCode === "Enter") contents.sendInputEvent({ type: "char", keyCode, modifiers });
      contents.sendInputEvent({ type: "keyUp", keyCode, modifiers });
    }, { pattern: TARGET_URL.source, where, keyCode, modifiers });
  }

  async clickInTarget(text: string): Promise<void> {
    const point = await this.inTarget<{ x: number; y: number }>(`(() => {
      const element = [...document.querySelectorAll("button, h1, a")].find((item) => item.textContent.trim() === ${JSON.stringify(text)});
      const rect = element.getBoundingClientRect();
      return { x: Math.round((rect.x + rect.width / 2) * devicePixelRatio / DPR), y: Math.round((rect.y + rect.height / 2) * devicePixelRatio / DPR) };
    })()`.replaceAll("DPR", String(await this.page.evaluate(() => devicePixelRatio))));
    await this.electron.evaluate(({ webContents }, { pattern, x, y }) => {
      const target = webContents.getAllWebContents().find((item) => new RegExp(pattern).test(item.getURL()))!;
      target.sendInputEvent({ type: "mouseMove", x, y });
      target.sendInputEvent({ type: "mouseDown", x, y, button: "left", clickCount: 1 });
      target.sendInputEvent({ type: "mouseUp", x, y, button: "left", clickCount: 1 });
    }, { pattern: TARGET_URL.source, ...point });
  }

  /** 고르느라 올려 둔 포인터를 치워 hover가 아닌 평소 배경색을 읽는다. */
  async backgroundOf(text: string): Promise<string> {
    await this.electron.evaluate(({ webContents }, pattern) => {
      webContents.getAllWebContents().find((item) => new RegExp(pattern).test(item.getURL()))?.sendInputEvent({ type: "mouseMove", x: 1, y: 1 });
    }, TARGET_URL.source);
    return this.inTarget(`getComputedStyle([...document.querySelectorAll("button, a")].find((item) => item.textContent.trim() === ${JSON.stringify(text)})).backgroundColor`);
  }

  async pick(text: string): Promise<void> {
    await this.page.getByRole("button", { name: "선택 모드" }).click();
    await expect(this.page.getByRole("button", { name: "고르는 중" })).toBeVisible();
    await this.waitForPicking();
    await this.clickInTarget(text);
    await expect(this.inspector.getByRole("heading", { level: 2 })).toContainText(`‘${text}’`);
  }

  async applyStyle(name: string): Promise<void> {
    // 가운데에는 미리보기 버튼이 있어 이름이 적힌 아래쪽을 누른다.
    const row = this.inspector.getByRole("listitem").filter({ has: this.page.getByText(name, { exact: true }) });
    // 화면 밖의 행은 그리지 않아 높이가 어림값이다.
    await row.scrollIntoViewIfNeeded();
    const { height } = (await row.boundingBox())!;
    await row.click({ position: { x: 20, y: height - 12 } });
  }

  /** 페이지 안의 선택 스크립트가 켜진 뒤에 눌러야 한다. 앞은 가짜, 뒤는 실제 picker의 표시다. */
  async waitForPicking(): Promise<void> {
    await expect
      .poll(() =>
        this.inTarget(`window.__fakePicker?.picking === true ||
          document.querySelector("[data-fitting-room]")?.style.cursor === "crosshair"`),
      )
      .toBe(true);
  }

  get inspector() {
    return this.page.getByRole("complementary", { name: "고른 요소" });
  }

  async targetView(): Promise<{ visible: boolean; width: number; zoom: number }> {
    return this.electron.evaluate(({ BrowserWindow }) => {
      const view = BrowserWindow.getAllWindows()[0]!.contentView.children.at(-1) as Electron.WebContentsView;
      return { visible: view.getVisible(), width: view.getBounds().width, zoom: view.webContents.getZoomFactor() };
    });
  }

  /** WebContentsView까지 함께 담아야 해서 Playwright 대신 macOS 창 캡처를 쓴다. */
  async screenshot(name: string): Promise<void> {
    if (!SCREENS_DIR || process.platform !== "darwin") return;
    mkdirSync(SCREENS_DIR, { recursive: true });
    const id = await this.electron.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]!.getMediaSourceId().split(":")[1]!,
    );
    await this.page.waitForTimeout(400);
    execFileSync("screencapture", ["-x", "-o", `-l${id}`, join(SCREENS_DIR, `${name}.png`)]);
  }

  async dispose(): Promise<void> {
    if (this.electron) {
      const closing = this.electron.close().catch(() => undefined);
      // 변경을 남긴 채 끝난 테스트는 앱이 닫기 전에 묻는다.
      const keep = this.page.getByRole("button", { name: "그대로 두고 닫기" }).click();
      await Promise.all([closing, keep.catch(() => undefined)]);
    }
    rmSync(this.root, { recursive: true, force: true });
  }
}

export const test = base.extend<{ app: TestApp }>({
  app: async ({}, use) => {
    const app = new TestApp();
    await use(app);
    await app.dispose();
  },
});
export { expect };
