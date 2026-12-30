import { Menu } from "electron";
import type { MenuItemConstructorOptions } from "electron";
import type { CommandId } from "../shared/ipc";

export function installMenu(run: (command: CommandId) => void): void {
  const item = (label: string, accelerator: string, command: CommandId): MenuItemConstructorOptions => ({
    label,
    accelerator,
    click: () => run(command),
  });
  const template: MenuItemConstructorOptions[] = [
    {
      label: "파일",
      submenu: [
        item("폴더 열기…", "CmdOrCtrl+O", "open-folder"),
        { type: "separator" },
        { role: "close", label: "창 닫기" },
      ],
    },
    {
      label: "편집",
      submenu: [
        item("되돌리기", "CmdOrCtrl+Z", "undo"),
        item("다시 하기", "CmdOrCtrl+Shift+Z", "redo"),
        { type: "separator" },
        { role: "cut", label: "잘라내기" },
        { role: "copy", label: "복사" },
        { role: "paste", label: "붙여넣기" },
        { role: "selectAll", label: "모두 선택" },
      ],
    },
    {
      label: "보기",
      submenu: [
        item("명령 팔레트…", "CmdOrCtrl+Shift+P", "palette"),
        item("선택 모드", "CmdOrCtrl+Shift+C", "toggle-select"),
        item("대상 화면 새로 고침", "CmdOrCtrl+R", "reload"),
        { type: "separator" },
        item("왼쪽 패널", "CmdOrCtrl+B", "toggle-left"),
        item("아래 패널", "CmdOrCtrl+J", "toggle-bottom"),
        item("다음 영역으로 초점 이동", "F6", "focus-next"),
      ],
    },
    {
      label: "창",
      submenu: [
        { role: "minimize", label: "최소화" },
        { role: "zoom", label: "확대/축소" },
      ],
    },
  ];
  if (process.platform === "darwin") {
    template.unshift({
      label: "Fitting Room",
      submenu: [
        { role: "about", label: "Fitting Room에 관하여" },
        { type: "separator" },
        { role: "hide", label: "Fitting Room 가리기" },
        { role: "hideOthers", label: "나머지 가리기" },
        { role: "unhide", label: "모두 보기" },
        { type: "separator" },
        { role: "quit", label: "Fitting Room 종료" },
      ],
    });
  }
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}
