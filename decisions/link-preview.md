# 링크 미리보기 (v2)

> F11(외부 URL 안전 fetch)·F18(URL 메타데이터 파서)·F12(요청 빈도 제한)·`POST /api/link-previews` 의 결정. 안건 4건을 이 파일에 누적한다 — 1 safe-fetch 정책 / 2 HTML 파서 라이브러리 / 3 기존 파서 결함 16개 처리 / 4 F12 코드 측 범위.
> 구현 자리: `v2/src/shared/lib/safe-fetch/`(architecture), `v2/src/features/link-preview/`. 작업 단위는 `todo/migrator-todo.md` Phase 3.

## 안건 1 — safe-fetch 정책 (F11)

### 결정

| # | 항목 | 결정 |
|---|---|---|
| S1 | 차단 IP 범위 | `net.BlockList` 에 **명시 목록**. IPv4: `0.0.0.0/8` · `10.0.0.0/8` · `100.64.0.0/10`(CGNAT) · `127.0.0.0/8` · `169.254.0.0/16`(링크로컬·클라우드 메타데이터) · `172.16.0.0/12` · `192.0.0.0/24` · `192.168.0.0/16` · `198.18.0.0/15` · `224.0.0.0/4`(멀티캐스트) · `240.0.0.0/4`(예약·브로드캐스트). IPv6: `::/128` · `::1/128` · `64:ff9b::/96`(NAT64) · `fc00::/7`(ULA) · `fe80::/10`(링크로컬) · `ff00::/8`(멀티캐스트). IPv4-mapped IPv6(`::ffff:a.b.c.d`)는 IPv4 규칙으로 판정(BlockList 가 자동으로 그렇게 본다 — 아래 사실 ①). 목록은 `shared/lib/safe-fetch/ip-policy.ts` 한 곳, 범위마다 경계값 단위 테스트 |
| S2 | URL·호스트명·포트 | 프로토콜 `http:`·`https:` 만. **userinfo**(`user:pass@`) 있으면 거부. 호스트명은 후행 점을 제거한 뒤 `localhost`·`*.localhost`·`*.local`·`*.internal`·`*.arpa` 거부. **포트는 생략(기본) 또는 `80`·`443` 만** — 그 외 포트는 거부(내부 서비스 포트 탐지 차단). 호스트가 숫자 IP(`net.isIP`, IPv6 는 대괄호 제거 후)면 DNS 해석 없이 S1 로 바로 판정. 진수·0패딩 표기(`0x7f000001`·`2130706433`·`0177.0.0.1`)는 `new URL()` 이 `127.0.0.1` 로 정규화하므로 별도 처리 없음(사실 ②) |
| S3 | DNS 해석·재바인딩(TOCTOU) | `dns.promises.lookup(host, { all: true })` 로 **모든 주소**를 받아 하나라도 S1 에 걸리면 차단. 통과하면 **해석한 그 주소로 접속을 고정**한다 — `undici` `Agent({ connect: { lookup } })` 에 미리 해석한 주소 목록을 돌려주는 lookup 을 넘긴다. Host 헤더·SNI 는 원래 호스트명이 유지된다(사실 ③). 검사와 접속 사이에 DNS 가 바뀌어도(재바인딩) 검사한 주소로만 붙는다. `undici` 는 Node 내장이라 import 할 수 없어 **패키지로 추가**(dependencies.md 행) — Node 24 내장과 같은 **7.x** 로 고정 |
| S4 | 리다이렉트 | `redirect: 'manual'`. 3xx 면 `Location` 을 **현재 URL 기준으로 해석**한 뒤 S2 → S1 → S3 를 **전부 다시** 거쳐 다음 hop. 최대 **3 hop**(4번째 3xx 는 `redirect-limit` 실패). `Location` 이 없거나 `http(s)` 가 아니면 실패. `https → http` 다운그레이드는 **허용**(검사는 같게 받는다 — 구형 쇼핑몰이 http 로 보내는 경우가 있다) |
| S5 | 크기 상한 | 본문은 스트림으로 **2 MB(2,097,152 바이트)** 까지만 읽는다. 초과하면 `reader.cancel()` 로 끊고 **거기까지 받은 HTML 로 파싱을 진행**한다(메타는 `<head>` 에 있다). 결과 타입에 `truncated: true` 를 실어 로그·테스트에서 구분한다. 실패로 보지 않는다 |
| S6 | 시간 상한·재시도 | 요청 전체 **8 초**(`AbortSignal.timeout(8_000)`, hop 합산 — 신호 하나를 모든 hop 에 넘긴다), 접속 **3 초**(undici Agent `connectTimeout: 3_000`). **재시도 없음** — 5xx·429·네트워크 오류·빈 응답 모두 한 번에 실패(기존 결함 14: 15 s ×3 재시도로 외부 사이트에 반복 요청 + 사용자 최대 60 s 대기 해소) |
| S7 | Content-Type·인코딩 | 응답 `Content-Type` 의 미디어 타입이 `text/html` 또는 `application/xhtml+xml` 일 때만 본문을 읽는다(없음·그 외는 `unsupported-type` 실패). 문자 집합은 **헤더 `charset` → 앞 1,024 바이트 안의 `<meta charset>`·`<meta http-equiv="content-type">` → UTF-8** 순으로 정하고 `TextDecoder(label)` 로 복호화(EUC-KR 포함 — 사실 ⑥). 모르는 label 은 UTF-8. 2xx 가 아닌 최종 응답은 `upstream { status }` 실패 |
| S8 | 요청 헤더 | 기존 앱의 헤더 집합 **유지** — Chrome 데스크톱 UA 문자열, `Accept: text/html,application/xhtml+xml,…`, `Accept-Language: en-US,en;q=0.9,ko;q=0.8`. FEATURES F18 의 "유지" 기준(정답 fixture 12쌍)이 이 헤더로 받은 HTML 이라 바꾸면 추출률 회귀를 재측정해야 한다. 정직한 봇 UA 는 기각(아래) |
| S9 | 테스트에서의 로컬 허용 | **제품 코드에 예외 없음.** `LINKLET_E2E` 등 어떤 플래그로도 사설·로컬 주소를 열지 않는다(testing T13 "로그인 우회 엔드포인트 없음" 과 같은 원칙). E2E 는 401·400(차단 URL) 경로만 보고, 200 경로는 `fetch`·`lookup` 을 주입한 단위·통합 테스트로 고정한다 |
| S10 | 결과 형태 | `safeFetchHtml(url, deps?)` 는 throw 하지 않고 분류된 결과를 돌려준다 — 성공 `{ ok: true, finalUrl, html, truncated }` / 실패 `{ ok: false, reason: 'blocked' \| 'redirect-limit' \| 'timeout' \| 'too-large'(S5 로 현재는 발생하지 않음, 타입만 예약) \| 'unsupported-type' \| 'upstream', status? }`. **차단 이유(어느 규칙에 걸렸는지)는 결과에도 응답에도 넣지 않는다** — 내부망 탐지 힌트. 서비스가 `AppError` 로 바꾼다(error-handling E1: `blocked` → 400 `VALIDATION_FAILED`, 나머지 → 502 `UPSTREAM_FAILED`). `deps` 로 `fetch`·`lookup`·`now` 를 주입할 수 있어 테스트가 네트워크 없이 돈다 |

### 확인한 사실 (2026-11-29, Node 24.21.0 로컬 실행 + 공식 문서)

① `net.BlockList` — `addSubnet(net, prefix, 'ipv4' | 'ipv6')`, `check(address, type)`. IPv4-mapped IPv6 주소를 `'ipv6'` 로 검사하면 IPv4 규칙에 걸린다(로컬 실험: `::ffff:127.0.0.1` 이 `127.0.0.0/8` 규칙에 매치). `addCIDR` 는 24.21.0 에서 추가됐지만 쓰지 않는다(`addSubnet` 으로 충분). https://nodejs.org/docs/latest-v24.x/api/net.html#class-netblocklist
② WHATWG URL 파서는 IPv4 호스트를 숫자로 파싱해 점 10진수로 다시 쓴다 — `0x7f000001`·`2130706433`·`0177.0.0.1` → `127.0.0.1`, `[::ffff:127.0.0.1]` → `[::ffff:7f00:1]`, 호스트 소문자화, userinfo 분리. `localhost.`(후행 점) 은 그대로 남는다(S2 가 직접 제거). https://url.spec.whatwg.org/#concept-ipv4-parser
③ undici `Agent({ connect: { lookup(hostname, options, callback) } })` — connector 가 `net.connect`/`tls.connect` 옵션을 그대로 받으므로 `lookup` 으로 접속 주소를 바꿀 수 있다. 로컬 실험(undici 7.30.2): `http://pinned.invalid/` 를 lookup 이 `127.0.0.1` 로 돌려주자 접속은 127.0.0.1, 서버가 받은 `Host` 는 `pinned.invalid`. TLS 의 SNI 도 `servername`(호스트명) 그대로. https://github.com/nodejs/undici/blob/main/docs/docs/api/Connector.md · Client 기본값 `connectTimeout 10e3`·`headersTimeout 300e3`·`bodyTimeout 300e3`: https://github.com/nodejs/undici/blob/main/docs/docs/api/Client.md
④ Node fetch `redirect: 'manual'` 은 3xx 상태와 `Location` 헤더를 그대로 돌려준다(브라우저의 opaque-redirect 와 다름 — 로컬 실험: 302 + Location). fetch `init.dispatcher` 로 Agent 를 넘긴다. https://github.com/nodejs/undici/blob/main/docs/docs/api/Fetch.md · Next 16 의 fetch 패치(`patch-fetch.js`)는 `init` 을 원래 fetch 에 그대로 넘기므로 `dispatcher` 가 살아 있다(소스 확인). 다만 safe-fetch 는 Next 캐시 의미를 피하기 위해 **`undici` 패키지의 `fetch` 를 직접** 쓴다 — 전역 fetch 와 Agent 의 메이저가 어긋날 일도 없다
⑤ `dns.promises.lookup(hostname, { all: true })` → `[{ address, family }]`, OS `getaddrinfo`, 기본 순서 `verbatim`. https://nodejs.org/docs/latest-v24.x/api/dns.html#dnspromiseslookuphostname-options
⑥ `TextDecoder` 는 Encoding Standard 의 label 을 받는다(`euc-kr` 포함, Node 24 는 full-icu 내장 — 로컬 실험 ICU 78.3 에서 EUC-KR 복호화 확인). https://encoding.spec.whatwg.org/#names-and-labels
⑦ `ReadableStreamDefaultReader.cancel()` 로 본문을 상한에서 끊을 수 있다(로컬 실험). `AbortSignal.timeout`·`AbortSignal.any` 사용 가능
⑧ Vercel Hobby 함수: `maxDuration` 기본·최대 300 초, 응답 본문 4.5 MB, 메모리 2 GB — 8 초·2 MB 상한에 제약 없음. https://vercel.com/docs/functions/limitations
⑨ `undici` 레지스트리(2026-11-29): `latest` 8.14.0, `seven` 7.30.2(둘 다 2026-11-27 갱신 — 7.x 유지보수 중), `engines.node >=22.19.0`, MIT, 의존성 없음. Node 24.21.0 내장은 7.29.1(`process.versions.undici`), `node:undici` 로 import 할 수 없다
⑩ 기존 앱(`lib/services/url-metadata.ts`, AUDIT H2): 호스트명 문자열·정규식 검사만, DNS·IP 검사 없음, `redirect: 'follow'`, `AbortSignal.timeout(15000 + retry*5000)` 최대 3회, Content-Type 에 `text/html` 포함만 확인, 크기 상한 없음, og:image 무검사 다운로드, `/api/metadata` 비로그인 허용

### 이유

- architecture 가 safe-fetch 에 요구한 네 가지(DNS→IP 검사·리다이렉트 재검사·크기·시간 제한)를 Node 내장(`BlockList`·`dns`·`URL`·`TextDecoder`·스트림)으로 거의 다 채울 수 있다. 추가 의존성은 접속 IP 고정을 위한 `undici` 하나
- 호스트명 문자열 검사(기존)는 DNS 가 사설 IP 를 가리키는 도메인·리다이렉트·진수 표기에 전부 뚫린다(H2). 판정을 **해석된 IP** 에 두고 hop 마다 반복하는 것이 재발을 막는 구조
- 재바인딩 창은 짝수 번째 질의에 사설 IP 를 주는 DNS 하나로 열린다. 재해석(B안)은 창을 좁힐 뿐 없애지 못하고, 고정 접속은 의존성 1개로 창을 없앤다
- 크기·시간·재시도 상한은 외부 사이트에 대한 예의이자 서버리스 비용 상한이다. 2 MB 에서 잘라 파싱해도 OG·JSON-LD 는 `<head>` 에 있어 결과를 낼 수 있다
- 제품 코드에 테스트용 우회를 두지 않는 것은 testing T13·env 결정(배포 운영에서 `LINKLET_E2E` 거부)과 같은 선. 주입 가능한 `deps` 로 테스트 가능성을 확보한다

### 기각된 대안

- (S1) 호스트명·IP 정규식 유지 — H2 재발. 정규식은 IPv6·mapped·진수 표기를 놓친다
- (S2) 포트 제한 없음 — 공개 호스트의 비표준 포트(6379·9200·22 …)로 내부 서비스 탐지가 가능해진다. 쇼핑몰은 표준 포트
- (S3-B) 해석·검사 뒤 일반 fetch(재해석) — 검사와 접속 사이 창이 남는다
- (S3) 해석한 IP 를 URL 에 직접 넣고 `Host` 헤더를 수동 지정 — TLS SNI·인증서 검증이 IP 기준이 되어 https 가 깨진다
- (S4) `https → http` 다운그레이드 거부 — 구형 쇼핑몰 리다이렉트를 막아 추출률이 떨어진다. 검사는 동일하게 받으므로 보안상 이득이 없다
- (S4) `redirect: 'follow'` + 최종 URL 검사 — 중간 hop 이 내부 주소면 요청이 이미 나간다
- (S5) 2 MB 초과 시 502 실패 — 큰 상품 페이지가 전부 실패한다. 상한에서 잘라도 메타는 대부분 앞에 있다
- (S6) 기존 15 초 ×3 재시도 유지 — 외부 사이트 반복 요청·60 초 대기. 결함 14
- (S7) UTF-8 만 — EUC-KR 쇼핑몰 제목이 깨진다(결함 13)
- (S8) 정직한 봇 UA(`Mozilla/5.0 (compatible; Linklet/1.0; +URL)`) — 운영 정책상 더 떳떳하지만 많은 쇼핑몰이 봇 UA 에 차단·다른 HTML 을 준다. FEATURES "유지" 기준이 Chrome UA 로 받은 fixture 라 바꾸려면 재측정이 필요. 확장 지점으로 남긴다
- (S9) `LINKLET_E2E=1` 이면 로컬 호스트 허용 — 제품 코드에 SSRF 가드 우회 경로가 생긴다. env 결정은 배포 운영에서 이 플래그를 거부하지만 "운영에서 안 켜진다" 에 기대는 가드는 두지 않는다
- 외부 미리보기 API(Microlink 등) — 무료 한도·외부 의존·사용자 URL 유출. INTENT 예산 원칙과 어긋남
- `ssrf-req-filter`·`request-filtering-agent` 같은 패키지 — `BlockList` + `lookup` 으로 같은 일을 하고, 유지보수·범위 목록을 우리가 통제하는 쪽이 낫다

### 확장 지점

- **이미지 fetch(F20, Phase 4)**: og:image 를 R2 로 재업로드할 때 같은 S1~S6 을 쓰는 `safeFetchBytes(url, { accept: image/*, maxBytes })` 변형을 같은 폴더에 추가한다. 기존 앱의 "og:image 무검사 다운로드"(H2) 는 그때 닫힌다
- **차단 범위 추가**: 6to4 `2002::/16`·Teredo `2001::/32`(IPv4 내장)가 문제되면 S1 목록에 행만 추가. 목록은 ip-policy.ts 한 곳
- **UA 변경**: 봇 UA 로 바꾸려면 fixture 12쌍을 새 UA 로 다시 받아 동등성을 재측정한 뒤 S8 갱신
- **상한 조정**: 2 MB·8 초·3 hop 은 상수 하나씩. 운영 로그(`truncated`·`timeout` 비율)로 조정
- **허용 포트**: 비표준 포트 쇼핑몰 요구가 생기면 S2 허용 목록에 추가(결정 변경)

### 결정일

2026-11-29 (사용자: 추천대로)

### 갱신 이력

- 2026-11-29 안건 1 최초 결정
