# Fitting-room

내 프로젝트를 띄워 놓고 화면에서 컴포넌트를 고르면, 바꿀 수 있는 스타일을 보여 주고 누르는 즉시 코드에 반영하는 데스크톱 앱.

- `apps/desktop` Electron 앱
- `packages/contract` 패키지 사이의 공용 타입
- `packages/runner` 별도 worktree와 Docker로 프로젝트 실행·정리
- `packages/picker` 화면 요소 선택, 원본 코드 위치 찾기
- `packages/editor` 코드 분석·수정·되돌리기
- `packages/catalog` 스타일 모음
- `examples/sample-shop` 시험용 프로젝트

원본 폴더는 고치지 않는다. 모든 편집은 앱이 만든 worktree에서 한다.

## 실행

Node 24 이상, pnpm, Docker Desktop이 필요하다.

```bash
pnpm install
pnpm --filter @fitting-room/desktop build
pnpm --filter @fitting-room/desktop start
```

앱에서 "폴더 열기"를 누르고 프로젝트 폴더를 고른다. 처음이면 `examples/sample-shop`으로 해 볼 수 있다. 처음 열 때는 이미지를 만드느라 1~2분쯤 걸린다.

열 수 있는 프로젝트의 조건:

- git 저장소이고 커밋이 하나 이상 있다. 마지막 커밋을 기준으로 연다.
- Docker Compose로 개발 서버가 뜨고, 소스 폴더가 바인드 마운트되어 있다.
- React 19와 Tailwind를 쓴다. 지금까지는 Next.js 샘플로만 확인했다.

고친 내용은 "패치 저장"으로 내보내 원본 저장소에서 `git apply`로 적용한다.

닫으면 컨테이너, 볼륨, 네트워크, 사본을 지운다. 이미지는 다음에 빨리 열려고 프로젝트마다 하나만 남긴다.

## 시험

```bash
pnpm typecheck
pnpm test
pnpm --filter @fitting-room/desktop test:e2e         # 가짜 데이터로 앱 화면
pnpm --filter @fitting-room/desktop test:next        # 실제 Next 화면
pnpm --filter @fitting-room/desktop test:e2e:docker  # 전부 실제. 다른 Docker 빌드와 겹치지 않게 돌린다
```
