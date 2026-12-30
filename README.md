# fitting-room

내 프로젝트를 띄워 놓고 화면에서 컴포넌트를 고르면, 바꿀 수 있는 스타일을 보여 주고 누르는 즉시 코드에 반영하는 데스크톱 앱.

- `apps/desktop` Electron 앱
- `packages/contract` 패키지 사이의 공용 타입
- `packages/runner` 별도 worktree와 Docker로 프로젝트 실행·정리
- `packages/picker` 화면 요소 선택, 원본 코드 위치 찾기
- `packages/editor` 코드 분석·수정·되돌리기
- `packages/catalog` 스타일 모음
- `examples/sample-shop` 시험용 프로젝트

원본 폴더는 고치지 않는다. 모든 편집은 앱이 만든 worktree에서 한다.
