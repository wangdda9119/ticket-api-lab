# Ticket API Lab

본인 로그인 세션으로 공연 조회·좌석 선점·주문·결제 시작을 HTTP만으로 진행할 수 있는지 검증하는 프로젝트입니다. 우선 대상은 29CM이고, 인터파크 HTTP 구현을 출발점으로 사용합니다.

**현재 상태: 기획 및 조회 실습 단계. 현재 예매 성공이 검증된 봇이 아닙니다.**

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

인터파크 기본 상품은 과거 예제입니다. 비로그인 실험에서 HTTP 200이었지만 본문은 로그인 오류였습니다. 29CM 상품·공연·회차 조회는 성공했고 잔여석은 401로 중단됐습니다. [검증 기록](docs/EVIDENCE.md)을 확인하세요.

새 실행 로그는 scripts/에 생성되며 Git에서 제외됩니다. evidence/에는 검토한 비로그인 기록만 포함합니다. 쿠키·토큰·원본 HAR를 커밋하지 않습니다.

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

다음 작업은 로그인된 정상 예매 요청을 기록하고, 서비스별 명세가 확보된 단계만 HTTP로 구현하는 것입니다.
