# 출처와 재사용

## 기반 저장소

- [potados99/interpark-ticket-watcher](https://github.com/potados99/interpark-ticket-watcher)
- 기준 커밋: 18cf1df40cc00a5626737bee712ed0bf40e9bacd (2024-06-22).
- [핵심 Accessor.ts](https://github.com/potados99/interpark-ticket-watcher/blob/18cf1df40cc00a5626737bee712ed0bf40e9bacd/lib/actor/Accessor.ts).
- 원본 package.json의 라이선스 선언은 GPL-3.0-or-later입니다. Git 이력과 원저자 표기를 유지했습니다.
- GitHub의 공식 fork 기능으로 생성한 것이 아니라 이력을 보존한 파생 저장소입니다.
- 원본 README를 docs/upstream-README.md에 보존하고 기획·검증 문서와 조회 실습을 추가했습니다.
- 실제 서버를 호출하는 원본 테스트는 자동 실행에서 제외하고 계정 예시를 일반 값으로 바꿨습니다. 원본 예매 코드의 현재 작동을 보증하지 않습니다.

## 29CM 조회 참고

- [Kingfather0/BlackCombat](https://github.com/Kingfather0/BlackCombat)
- 기준 커밋: de92d1d8c6a72442d478ac37bc19d75fea6e2990.
- 실제 workflow 기준 소스는 scripts/ticket-watch-29cm.js입니다.
- 저장소 전체를 포함하지 않았습니다. 공개 조회 경로를 참고해 별도 진단 스크립트를 작성했습니다.
- 이 팬 프로젝트는 29CM 공식 SDK나 예매 봇이 아닙니다.

## 비교 자료

[brokenleg13/selfuse-ticket-bot](https://github.com/brokenleg13/selfuse-ticket-bot)은 작성자가 인터파크 선점·결제 페이지 진입을 보고했지만 브라우저 확장 방식입니다. 이 프로젝트에서는 직접 성공을 검증하지 않았습니다.

소스 존재, 로컬 빌드 성공, 실서비스 예매 성공을 구분합니다.
