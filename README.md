# Fitting-room

내 프로젝트를 띄워 놓고 화면에서 컴포넌트를 고르면, 바꿀 수 있는 스타일을 보여 주고 누르는 즉시 코드에 반영하는 데스크톱 앱.

- `apps/desktop` Electron 앱
- `packages/contract` 패키지 사이의 공용 타입
- `packages/runner` 폴더에서 프론트엔드를 찾아 개발 서버 실행·정리
- `packages/picker` 화면 요소 선택, 원본 코드 위치 찾기
- `packages/editor` 코드 분석·수정·되돌리기
- `packages/catalog` 스타일 모음
- `examples` 시험용 프로젝트. `sample-shop`은 Next와 Tailwind, `sample-vue`는 Vue와 일반 CSS

스타일을 적용하면 연 폴더의 코드가 바로 바뀐다. 되돌리기는 앱이 바꾼 줄만 되돌리고, 직접 고친 코드는 건드리지 않는다.

## 실행

Node 24 이상과 pnpm이 필요하다.

```bash
pnpm install
pnpm --filter @fitting-room/desktop build
pnpm --filter @fitting-room/desktop start
```

앱에서 "폴더 열기"를 누르고 프로젝트 폴더를 고른다. 처음이면 `examples/sample-shop`으로 해 볼 수 있다.

- 백엔드와 DB는 띄우지 않는다. 필요하면 먼저 켜 둔다.
- 폴더에서 Next.js, Vite, React Router, Create React App 화면을 찾아 `package.json`의 개발 스크립트를 실행한다. 여러 개면 고르게 한다.
- 포트는 프로젝트가 정한 것을 쓴다. 다른 프로그램이 쓰고 있어 바뀌면 알려 준다.
- 개발 서버가 이미 떠 있으면 그 포트에 연결만 하고, 닫아도 끄지 않는다. 터미널, IDE, Docker Compose 무엇으로 띄웠든 된다. Docker는 `volumes`로 소스를 연결한 컨테이너여야 고친 코드가 화면에 나온다.
- 패키지는 미리 설치해 둔다. npm, pnpm, yarn, bun 중 무엇을 쓰는지는 lock 파일을 보고 알아낸다.
- 닫으면 앱이 띄운 개발 서버만 끈다. 바꾼 코드는 그대로 둘지 되돌릴지 고른다.

React 19나 Vue 3를 쓰는 프로젝트여야 한다. 스타일을 어떻게 적을지는 프로젝트를 보고 정한다.

| 프로젝트 | 적는 곳 |
| --- | --- |
| React + Tailwind | 원래처럼 클래스로 |
| React, Tailwind 없음 | 그 컴포넌트가 쓰는 CSS·SCSS·Less 파일이나 CSS Modules. 없으면 `fitting-room.css`를 하나 만들어 연결 |
| Vue | 그 `.vue` 파일의 `<style scoped>` |

일반 CSS로 적은 것은 이름이 `fr-`로 시작하고, 다른 스타일로 바꾸거나 되돌리면 함께 지워진다. Nuxt, pug 템플릿, styled-components는 아직 고치지 못한다.

## 스타일 찾기

버튼 스타일 128개가 들어 있다. 이름이나 분류로 찾거나, "더 둥글게"처럼 지금 고른 버튼과 견주는 조건, 모양, 색으로 거른다.

"세부 조절"을 펼치면 여백, 글자 크기와 굵기, 테두리 두께와 색, 모서리 둥글기, 바탕색, 글자색을 직접 맞출 수 있다. 움직이는 동안에는 화면에서만 보이고, 손을 떼면 코드에 적는다. Tailwind 프로젝트에서는 `px-5`를 `px-6`으로 바꾸고 맞는 단계가 없을 때만 `px-[22px]`처럼 적는다. 나머지는 CSS 값을 고친다. 조절한 뒤 다른 스타일을 누르면 그 스타일의 값으로 바뀐다.

"조금 더 둥근 스타일"처럼 문장으로도 찾을 수 있다. 이 컴퓨터에 설치하고 로그인해 둔 [Claude Code](https://code.claude.com)나 [Codex](https://developers.openai.com/codex)(ChatGPT)를 그대로 실행한다. 스타일 목록 위의 스위치로 켜고, 오른쪽 위 설정에서 기본 에이전트를 고른다. 기본은 꺼져 있다. 입력한 문장, 스타일 목록, 고른 버튼의 크기와 밝기만 보내고 프로젝트 코드는 보내지 않는다. 앱은 로그인 정보를 읽지 않는다.

공개 라이브러리에서 옮긴 스타일의 저작권 표시는 `packages/catalog/THIRD-PARTY-NOTICES.md`에 있다.

Next.js와 Vite(React, Vue)는 실제로 띄워 확인했고, macOS에서만 시험했다. 고른 프론트엔드 폴더 밖의 코드(모노레포의 공용 UI 패키지 등)는 고치지 못한다.

## Mac 앱 만들기

```bash
pnpm --filter @fitting-room/desktop dist:mac   # apps/desktop/release/에 .dmg가 생긴다
pnpm --filter @fitting-room/desktop test:mac   # 만든 앱으로 실제 프로젝트 시험
```

Apple Silicon용이다. Apple 개발자 인증서로 서명하지 않아서, 내려받은 다른 Mac에서는 처음 열 때 시스템 설정 → 개인정보 보호 및 보안에서 허용해야 한다.

## 시험

```bash
pnpm --filter @fitting-room/catalog build:css  # 스타일을 고쳤을 때 일반 CSS를 다시 만든다
pnpm typecheck
pnpm test
pnpm --filter @fitting-room/desktop test:e2e   # 가짜 데이터로 앱 화면
pnpm --filter @fitting-room/desktop test:real  # 가짜 없이 Next, Vite, Vue. 패키지를 내려받고, Docker가 켜져 있으면 컨테이너도 쓴다
```
