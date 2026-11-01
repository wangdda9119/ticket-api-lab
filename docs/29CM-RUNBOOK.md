# 29CM HTTP 실행기

검증일: 2026-11-02 KST. 실행 환경: Windows, Node 22.19.0.

추가 실서버 테스트: 사용자가 “최정윤 공연 실제 선점부터 결제 직전까지, 결제 제외”를 지시한 뒤 01:21 KST에 실행했습니다. D열 1·2번을 한 번 선점하고 주문 처리 ID와 결제 준비 데이터를 생성했습니다. 01:22 재조회에서 두 좌석 모두 `seatPreemptStatusCode=1`, `seatSaleStatusCode=0`임을 확인했습니다. 총액은 154,000원이며 PG 세션·결제 승인 요청은 없었습니다. [검증 기록](../evidence/29cm-live-hold-20261102.json).

## 현재 되는 것과 아직 검증하지 않은 것

| 단계 | 이번 실서버 확인 | 구현 |
|---|---|---|
| 로그인 세션 인식 | `/api/member/me` 정상, 사용자 ID는 출력하지 않음 | 완료 |
| 상품·회차·등급 수량·가격 | 최정윤 / 블랙컴뱃17 정상 응답 | 완료 |
| 개별 좌석 조회 | 최정윤 274개 기록, 공개 판매 후보 162개. 블랙컴뱃17은 `data: null` | 완료, null은 미공개로 표시 |
| 조건에 맞는 좌석 선택 | 최정윤 2석, 합계 154,000원 조회 기반 dry-run | 완료 |
| 정상 대기열 | 최정윤 eventKey 입장 후 ACTIVE 토큰 검증 성공 | 완료. WAITING→ADMITTED→complete는 모의 검증 |
| 결제수단 조회 | 본인 Bearer로 SUCCESS, 결제수단 8개·카드사 19개 | 완료 |
| 좌석 선점 | 새 실행기로 2석 성공 응답 및 후속 좌석 조회 확인 | 실서버 성공. 실패 경로는 모의 검증 |
| 주문 처리 ID | 새 실행기로 선점 뒤 HTTP 200·정상 업무 응답·ID 발급 확인 | 실서버 성공 |
| 결제 준비 데이터 | 실제 발급 ID와 선점 좌석으로 `ticketReqData`, `orderReqData`, `processEndTime` 생성 | 로컬 데이터 생성 성공. 실제 사이트 화면과의 호환은 미검증 |
| PG 결제창·결제 승인·구매 완료 | 미실행 | 이번 범위 제외, 호출 경로 없음 |

`CHECKOUT_DATA_READY`는 선점 성공 응답과 주문 처리 ID를 받고 로컬 결제 준비 데이터를 구성했다는 뜻입니다. 실제 주문 확정·구매 완료를 뜻하지 않습니다. URL 하나만 열어서는 사이트 결제 화면이 동작하지 않을 수 있습니다. 사이트는 브라우저 저장소도 사용합니다. 본 실행기는 브라우저를 켜거나 저장소에 주입하지 않습니다.

## 왜 중단됐었는가

이전 컴퓨터 사용 도구는 URL을 확인하지 못해 접근을 중단했습니다. 그것만으로 29CM 서버가 요청을 차단했다고 판단할 수 없습니다. 제공된 cURL 파일을 코드에서 데이터로 읽어 재현한 독립 HTTP 조회는 성공했습니다. HTTP 401인 비로그인 요청과 컴퓨터 사용 도구의 접근 실패는 구분해야 합니다.

## 설치 및 조회

새 실행기는 외부 패키지 설치 없이 Node 22 이상에서 작동합니다. `npm start`는 오래된 인터파크 실행기이므로 사용하지 않습니다.

```powershell
$curlFile = 'C:\private\ticket-request.txt'
node scripts/ticket29cm.mjs inspect --curl $curlFile --item 4244274 --turn 12467
node scripts/ticket29cm.mjs inspect --curl $curlFile --item 4347803 --turn 12626
```

cURL 텍스트는 Bash 형식의 `Copy as cURL`이며 실행하지 않고 파싱합니다. URL 호스트가 `ticket.29cm.co.kr`인지 검증하고 인증 헤더를 메모리에만 보관합니다. 일반 로그에 쿠키·토큰·사용자 ID·쿼리 값을 출력하지 않습니다. 세션 갱신 자동화는 없으므로 401이면 새 로그인 세션의 cURL이 필요합니다.

결제수단 조회에는 사이트의 공통 APIService와 같이 동일 계정의 Bearer를 고정된 `commerce-api.29cm.co.kr`로만 전달합니다. 원본 Cookie 전체를 다른 호스트로 전달하지 않습니다. 별도의 commerce 요청을 복사했다면 `--commerce-curl <파일>`도 지원합니다. 대기열 호스트에는 29CM 로그인 쿠키나 계정 Bearer를 전송하지 않습니다.

## 좌석과 금액 설정

정확한 좌석 ID를 지정하는 방법:

```json
{
  "itemId": 4244274,
  "turnSequence": 12467,
  "seatIds": ["inspect에서_확인한_ID"],
  "maxTotalKrw": 77000
}
```

등급 우선순위로 선택하는 방법:

```json
{
  "itemId": 4244274,
  "turnSequence": 12467,
  "selection": {
    "quantity": 2,
    "gradeCodes": ["001"],
    "arrangement": "same-row-consecutive",
    "preferredRows": []
  },
  "maxTotalKrw": 154000
}
```

`gradeCodes` 순서대로 검색하며 다른 등급을 임의로 선택하지 않습니다. `same-row-consecutive`는 같은 층·블록·열의 연속 번호를 뜻하고 물리적인 통로나 좌석 간 거리를 보장하지 않습니다. `any`는 같은 등급 내에서 떨어진 좌석도 허용합니다. `preferredRows`는 선호 순서이며 필수 열 제한은 아닙니다. 수량은 사람 수가 아닌 API 좌석 단위입니다. 테이블·스카이박스 묶음 좌석의 인원 수는 상품 설명으로 별도 확인해야 합니다.

공개 회차 재고에 포함된 등급만 선택합니다. 가격 API에 나타나더라도 미판매·사전예매 등 비공개 관리 등급을 후보로 사용하지 않습니다. 정상가가 한 가지로 확정된 지정석, KRW, 모바일/현장수령, 배송비 0인 경우를 지원합니다. 비율 수수료·할인 조건·자유석·자동배정·우편수령 등 확인하지 않은 형태는 중단합니다.

`examples/29cm-blackcombat17.json`은 좌석과 금액을 비워 둔 대상 공연 템플릿입니다. 원하는 좌석과 예산이 결정되지 않았으므로 구매 조건을 임의로 정하지 않았습니다. 오픈 뒤 inspect 결과로 채우거나 `selection`을 설정하면 됩니다. 자동으로 18시에 실행하는 예약 작업은 만들지 않았습니다.

## dry-run과 실제 준비 실행

```powershell
# 조회·선택·금액 계산만 수행
node scripts/ticket29cm.mjs plan --curl $curlFile --config examples/29cm-practice-preferences.json

# 직접 설정한 조건으로 실제 선점을 시도하고 결제 전에 종료
node scripts/ticket29cm.mjs prepare --curl $curlFile --config runtime/my-selection.json --execute
```

순서: 로그인/상품/회차 확인 → 좌석·예산 검증 → 정상 대기열 입장 및 토큰 확인 → 최신 좌석 재조회 → 판매 유효성·결제수단 조회 → 선점 POST 1회 → 선점 성공/수량 확인 → 주문 처리 ID POST 1회 → 준비 데이터 저장.

상품의 `saleStatusCode=1`만으로 오픈을 판단하지 않습니다. 서버 시각과 `productOnlineSaleStartDateTime`/종료 시각을 함께 확인합니다. `prepare`는 오픈 전이면 선점하지 않습니다. 한 번의 실행에서 고빈도 조회·좌석 경쟁 재시도·실패한 POST 재전송을 하지 않습니다. 대기열은 서버가 제시하는 간격 이상으로 조회하며 최대 10분 대기합니다. 정상 입장이나 토큰 검증이 실패하면 중단합니다.

## 결과와 실패 복구

- `runtime/inspect-*.json`: 공개 상품 정보와 후보 좌석. 개인 계정 값 제외.
- `runtime/plan-*.json`: 선택 좌석·예상 총액. 선점하지 않은 결과.
- `runtime/prepare-current.private.json`: 진행 단계, 선점 요청/응답, 본인 회원 번호, 대기열 토큰, 주문 처리 ID, 결제 준비 데이터. **개인 파일이므로 공유·커밋하지 마세요.**
- `runtime/prepare.lock`: 동시에 두 실행기가 선점하는 것을 방지하는 잠금.

쓰기 요청 전에 복구 기록을 저장합니다. 타임아웃이나 통신 단절은 서버 실패를 뜻하지 않으므로 결과를 확인하지 않은 채 재전송하지 않습니다. `STOPPED_REVIEW_REQUIRED`이면 `failedAtStage`, `hold`, `orderId`를 확인합니다. 이미 선점했을 수 있으며 선점 유효시간이 지날 수 있습니다. 캡처한 사이트 코드는 `processEndTime` 기반 약 8분 UI 타이머를 사용하지만 서버의 선점 만료를 보장하는 값으로 처리하지 않습니다.

이전 `prepare-current.private.json`이 있으면 새 실행을 막습니다. 실제 예매 상태를 확인한 뒤 이 파일을 개인 보관 위치로 옮겨 다음 실행과 구분하세요. 프로세스 강제 종료 후 lock이 남았으면 해당 프로세스가 끝났는지도 확인해야 합니다. 자동 취소·자동 해제·자동 결제는 하지 않습니다.

## 검증 명령

```powershell
npm run test:29cm
npm test -- --runInBand
npm run build
```

새 테스트는 네트워크를 대체한 합성 데이터로 인증 범위, 토큰 만료, 대기열, 좌석 충돌, 공개 등급 제한, 가격 제한, 부분 선점, 쓰기 타임아웃, 기록 실패를 검증합니다. 실서버 테스트와 구분합니다. 기존 인터파크의 실서비스 테스트 3개는 건너뜁니다.

근거는 사용자가 제공한 HAR의 요청·응답과 그 안에 기록된 29CM 사이트 번들입니다. 원본 HAR, 로그인 응답, 복사한 cURL, 사이트 전체 번들은 저장소에 포함하지 않습니다. 공개 API 안정성 계약은 없으며 사이트 변경 시 재검증이 필요합니다.
