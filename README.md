# Ticket API Lab

본인 로그인 세션으로 공연 조회·좌석 선점·결제 준비를 HTTP만으로 진행하는 실험용 프로젝트입니다. 29CM 실행기를 별도로 구현했고 인터파크 원본은 참고용으로 보존합니다.

**2026-11-02 상태: 최정윤 공연에서 인증 조회→정상 대기열→지정석 2석 선점→주문 처리 ID 발급→결제 준비 데이터 생성까지 실서버 검증 완료. 결제는 실행하지 않았습니다.**

01:21 KST에 D열 1·2번(합계 154,000원)을 1회 선점했고, 01:22 재조회에서 두 좌석의 선점 상태를 확인했습니다. [실선점 검증 기록](evidence/29cm-live-hold-20261102.json). 임시 선점은 만료될 수 있으며 실제 사이트 결제 화면 렌더링은 검증하지 않았습니다.

**블랙컴뱃17 호환성 수정:** 최정윤과 달리 구역 선택이 먼저 필요합니다. 상위 공연장 ID로 조회한 `data: null`을 오픈 전 제약으로만 해석한 설명을 정정합니다. 01:40 KST 재검증에서 146개 구역과 F216의 82개 좌석 기록을 조회했습니다. 구역 선택·모바일 티켓 분기·정상 인증 갱신·제한된 오류 복구를 추가했습니다. [호환성 검증과 남은 조건](docs/BLACKCOMBAT-READINESS.md).

새 실행기는 Node.js 22 기본 모듈만 사용하며 브라우저를 조작하지 않습니다. [실행 안내 및 검증 범위](docs/29CM-RUNBOOK.md), [검증 기록](evidence/29cm-authenticated-20261102.json)을 먼저 확인하세요.

```powershell
# $curlFile에는 본인이 복사한 cURL 텍스트 파일 경로를 지정합니다.
node scripts/ticket29cm.mjs inspect --curl $curlFile --item 4347803 --turn 12626
node scripts/ticket29cm.mjs preflight --curl $curlFile --config examples/29cm-blackcombat17-rehearsal.json
node scripts/ticket29cm.mjs plan --curl $curlFile --config examples/29cm-practice-preferences.json
npm run test:29cm
```

`inspect`, `plan`, `preflight`는 예매 상태를 변경하지 않습니다. 인증 만료 시 정상 갱신 POST가 발생할 수 있습니다. `prepare --execute`는 실제 좌석을 선점할 수 있으며 결제 세션 생성·승인은 호출하지 않습니다. 좌석·가격 조건을 설정해야 실행됩니다. rehearsal 예제의 2석·40만 원은 호환성 점검용 가정이며 실제 구매 지시가 아닙니다. 인증자료와 개인 실행 결과는 `runtime/`에만 두며 Git에서 제외합니다.

## 출발점

[potados99/interpark-ticket-watcher](https://github.com/potados99/interpark-ticket-watcher)의 `18cf1df40cc00a5626737bee712ed0bf40e9bacd`를 기반으로 합니다. 원본 Git 이력과 `lib/` 구현을 보존했습니다. 원본 사용법은 [upstream-README](docs/upstream-README.md)에 있습니다.

원본 `lib/actor/Accessor.ts`에는 HTTP 로그인, 예매 세션 생성, 좌석 선점 POST가 있습니다. 결제 진행은 브라우저 콘솔로 이어집니다. 29CM 조회 참고 소스는 [Kingfather0/BlackCombat](https://github.com/Kingfather0/BlackCombat)이며 선점·주문·결제 구현은 없습니다.

## 목표

- 사용자가 직접 로그인하고 최초 정상 예매 과정의 요청을 수집합니다.
- 실행 단계에서는 브라우저 클릭 자동화 없이 HTTP 클라이언트로 처리합니다.
- 단일 계정·단일 공연·지정한 수량과 금액 범위부터 검증합니다.
- 좌석 선점, 주문 생성, 결제 시작, 실제 구매 완료를 구분해서 확인합니다.
- 서버가 요구하는 인증·대기 절차를 포함합니다. HTTP만으로 불가능한 단계는 제약으로 명시합니다.
- 결제 방식과 추가 본인인증을 확인하기 전에는 전체 구매 자동화나 오픈 1초 이내 성공을 보장하지 않습니다.

## 바로 실행

Node.js 22 이상. 두 조회 실습은 별도 npm 설치가 필요 없습니다.

```powershell
node scripts/interpark-http-probe.mjs
node scripts/check-29cm.mjs 4347803
```

위 두 스크립트는 초기 비로그인 실습입니다. 당시 29CM 잔여석은 401이었으며, 새 인증 실행기에서는 200을 확인했습니다. 과거 결과는 [초기 검증 기록](docs/EVIDENCE.md)에 보존합니다.

초기 조회 실습 로그는 scripts/, 새 실행기 로그는 runtime/에 생성되며 Git에서 제외됩니다. evidence/에는 인증정보와 개인 식별값을 제거한 검증 기록만 포함합니다. 쿠키·토큰·원본 HAR를 커밋하지 않습니다.

## 문서

- [개발 기획서](docs/PLAN.md): 구조, 단계별 완료 조건, 실패 복구
- [확인된 사실과 미확인 사항](docs/EVIDENCE.md)
- [요청 수집 절차와 명세 양식](docs/CAPTURE.md)
- [참고 저장소·라이선스](docs/REFERENCES.md)

## 원본 빌드

```powershell
npm.cmd ci --ignore-scripts --no-audit --no-fund
npm.cmd run build
node dist/index.js --help
```

위 빌드와 도움말은 검증했습니다. 원본 npm start는 반복 조회·선점·Slack 통지 흐름이며 Runner.ts는 설정 전체를 출력합니다. 실계정 비밀번호를 원본 실행 인자로 전달하는 방식은 새 실행기의 기본 사용법으로 채택하지 않습니다. 실제 서버를 호출하는 원본 테스트는 자동 실행에서 제외했습니다.

남은 검증은 블랙컴뱃17 오픈 후 실제 대기열·선점·주문 ID 발급 및 실제 사이트 결제 화면에 준비 데이터를 넘기는 과정입니다. 공개 응답을 이용한 모의 테스트는 실서버 선점 성공을 보장하지 않습니다. 실제 결제·결제사 인증·구매 완료는 이번 구현 범위에 포함되지 않습니다.
