# 링크 미리보기 (v2)

> F11(외부 URL 안전 fetch)·F18(URL 메타데이터 파서)·F12(요청 빈도 제한)·`POST /api/link-previews` 의 결정. 안건 4건을 이 파일에 누적한다 — 1 safe-fetch 정책 / 2 HTML 파서 라이브러리 / 3 기존 파서 결함 16개 처리 / 4 F12 코드 측 범위.
> 구현 자리: `v2/src/shared/lib/safe-fetch/`(architecture), `v2/src/features/link-preview/`. 작업 단위는 `todo/migrator-todo.md` Phase 3.

## 안건 1 — safe-fetch 정책 (F11)

### 결정

| # | 항목 | 결정 |
|---|---|---|
| S1 | 차단 IP 범위 | `net.BlockList` 에 **명시 목록**. IPv4: `0.0.0.0/8` · `10.0.0.0/8` · `100.64.0.0/10`(CGNAT) · `127.0.0.0/8` · `169.254.0.0/16`(링크로컬·클라우드 메타데이터) · `172.16.0.0/12` · `192.0.0.0/24` · `192.168.0.0/16` · `198.18.0.0/15` · `224.0.0.0/4`(멀티캐스트) · `240.0.0.0/4`(예약·브로드캐스트) · `192.88.99.0/24`(6to4 릴레이, 폐기 — 2026-12-12 추가). IPv6: `::/128` · `::1/128` · `64:ff9b::/96`(NAT64) · `fc00::/7`(ULA) · `fe80::/10`(링크로컬) · `ff00::/8`(멀티캐스트). **2026-12-12 추가 — IPv4 를 품거나 폐기된 범위**: `::/96`(IPv4-compatible) · `::ffff:0:0:0/96`(IPv4-translated) · `64:ff9b:1::/48`(로컬 NAT64) · `100::/64`(discard) · `2001::/32`(Teredo) · `2002::/16`(6to4) · `fec0::/10`(site-local). IPv4-mapped IPv6(`::ffff:a.b.c.d`)는 IPv4 규칙으로 판정(BlockList 가 자동으로 그렇게 본다 — 아래 사실 ①). 목록은 `shared/lib/safe-fetch/ip-policy.ts` 한 곳, 범위마다 경계값 단위 테스트 |
| S2 | URL·호스트명·포트 | 프로토콜 `http:`·`https:` 만. **userinfo**(`user:pass@`) 있으면 거부. 호스트명은 후행 점을 제거한 뒤 `localhost`·`*.localhost`·`*.local`·`*.internal`·`*.arpa` 거부. **포트는 생략(기본) 또는 `80`·`443` 만** — 그 외 포트는 거부(내부 서비스 포트 탐지 차단). 호스트가 숫자 IP(`net.isIP`, IPv6 는 대괄호 제거 후)면 DNS 해석 없이 S1 로 바로 판정. 진수·0패딩 표기(`0x7f000001`·`2130706433`·`0177.0.0.1`)는 `new URL()` 이 `127.0.0.1` 로 정규화하므로 별도 처리 없음(사실 ②) |
| S3 | DNS 해석·재바인딩(TOCTOU) | `dns.promises.lookup(host, { all: true })` 로 **모든 주소**를 받아 하나라도 S1 에 걸리면 차단. 통과하면 **해석한 그 주소로 접속을 고정**한다 — `undici` `Agent({ connect: { lookup } })` 에 미리 해석한 주소 목록을 돌려주는 lookup 을 넘긴다. Host 헤더·SNI 는 원래 호스트명이 유지된다(사실 ③). 검사와 접속 사이에 DNS 가 바뀌어도(재바인딩) 검사한 주소로만 붙는다. `undici` 는 Node 내장이라 import 할 수 없어 **패키지로 추가**(dependencies.md 행) — Node 24 내장과 같은 **7.x** 로 고정 |
| S4 | 리다이렉트 | `redirect: 'manual'`. 3xx 면 `Location` 을 **현재 URL 기준으로 해석**한 뒤 S2 → S1 → S3 를 **전부 다시** 거쳐 다음 hop. 최대 **3 hop**(4번째 3xx 는 `redirect-limit` 실패). `Location` 이 없거나 `http(s)` 가 아니면 실패. `https → http` 다운그레이드는 **허용**(검사는 같게 받는다 — 구형 쇼핑몰이 http 로 보내는 경우가 있다) |
| S5 | 크기 상한 | 본문은 스트림으로 **2 MB(2,097,152 바이트)** 까지만 읽는다. 초과하면 `reader.cancel()` 로 끊고 **거기까지 받은 HTML 로 파싱을 진행**한다(메타는 `<head>` 에 있다). 결과 타입에 `truncated: true` 를 실어 테스트에서 구분한다(성공은 로그를 남기지 않는다 — L4. 2026-12-13 문구 정정: 처음 문구는 "로그·테스트"). 실패로 보지 않는다 |
| S6 | 시간 상한·재시도 | 요청 전체 **8 초**(`AbortSignal.timeout(8_000)`, hop 합산 — 신호 하나를 모든 hop 에 넘긴다), 접속 **3 초**(undici Agent `connectTimeout: 3_000`). **재시도 없음** — 5xx·429·네트워크 오류·빈 응답 모두 한 번에 실패(기존 결함 14: 15 s ×3 재시도로 외부 사이트에 반복 요청 + 사용자 최대 60 s 대기 해소) |
| S7 | Content-Type·인코딩 | 응답 `Content-Type` 의 미디어 타입이 `text/html` 또는 `application/xhtml+xml` 일 때만 본문을 읽는다(없음·그 외는 `unsupported-type` 실패). 문자 집합은 **헤더 `charset` → 앞 1,024 바이트 안의 `<meta charset>`·`<meta http-equiv="content-type">` → UTF-8** 순으로 정하고 `TextDecoder(label)` 로 복호화(EUC-KR 포함 — 사실 ⑥). 모르는 label 은 UTF-8. 2xx 가 아닌 최종 응답은 `upstream { status }` 실패 |
| S8 | 요청 헤더 | 기존 앱의 헤더 집합 **유지** — Chrome 데스크톱 UA 문자열, `Accept: text/html,application/xhtml+xml,…`, `Accept-Language: en-US,en;q=0.9,ko;q=0.8`. FEATURES F18 의 "유지" 기준(정답 fixture 12쌍)이 이 헤더로 받은 HTML 이라 바꾸면 추출률 회귀를 재측정해야 한다. 정직한 봇 UA 는 기각(아래) |
| S9 | 테스트에서의 로컬 허용 | **제품 코드에 예외 없음.** `LINKLET_E2E` 등 어떤 플래그로도 사설·로컬 주소를 열지 않는다(testing T13 "로그인 우회 엔드포인트 없음" 과 같은 원칙). E2E 는 401·400(차단 URL) 경로만 보고, 200 경로는 `fetch`·`lookup` 을 주입한 단위·통합 테스트로 고정한다 |
| S10 | 결과 형태 | `safeFetchHtml(url, deps?)` 는 throw 하지 않고 분류된 결과를 돌려준다 — 성공 `{ ok: true, finalUrl, html, truncated }` / 실패 `{ ok: false, reason: 'blocked' \| 'redirect-limit' \| 'timeout' \| 'too-large'(S5 로 현재는 발생하지 않음, 타입만 예약) \| 'unsupported-type' \| 'upstream', status? }`. **차단 이유(어느 규칙에 걸렸는지)는 응답에 넣지 않는다** — 내부망 탐지 힌트. 결과에는 서버 로그용 규칙 종류만 담는다(L6, 2026-12-13 변경 — 이전: 결과에도 넣지 않음). 차단 결과 모양은 `{ ok: false, reason: 'blocked', rule, hop }`. 서비스가 `AppError` 로 바꾼다(error-handling E1: `blocked` → 400 `VALIDATION_FAILED`, 나머지 → 502 `UPSTREAM_FAILED`). `deps` 로 `fetch`·`lookup`·`timeoutMs` 를 주입할 수 있어 테스트가 네트워크 없이 돈다. 없는 도메인·DNS 실패는 `upstream`(정책 위반이 아니라 대상 쪽 실패) |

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
⑪ (2026-12-13, `next` 16.3.6 `dist/server/image-optimizer.js` `fetchExternalImage`·`is-private-ip.js`) `dangerouslyAllowLocalIP` 가 꺼져 있으면 `dns.lookup` 결과가 `ipaddr.js` 의 `unicast` 가 아닌 주소를 거부한다. 검사 뒤 전역 `fetch(href)` 로 **다시 해석해** 접속하고(접속 고정 없음), lookup 이 실패하면 호스트명 문자열로 판정해 통과시키며, 거부·실패 시 `_log.error('upstream image', href, …)` 로 URL 을 남긴다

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

- **이미지 fetch(F20, Phase 4)**: og:image 를 R2 로 재업로드할 때 같은 S1~S6 을 쓰는 `safeFetchBytes(url, { accept: image/*, maxBytes })` 변형을 같은 폴더에 추가한다. 기존 앱의 "og:image 무검사 다운로드"(H2) 는 그때 닫힌다. **서버가 외부 이미지를 받는 경로는 이 변형 하나뿐**이다 — `next/image` 의 원격 이미지 최적화(`images.remotePatterns`·`dangerouslyAllowLocalIP`)는 열지 않는다. Next 16 최적화 서버도 사설 IP 를 검사하지만 검사 뒤 다시 DNS 를 풀어 접속하고(S3 접속 고정 없음 — 재바인딩), 범위 목록이 S1 과 다르며, 실패하면 URL 을 로그에 남긴다(사실 ⑪). 미리보기 `imageUrl` 은 브라우저가 `<img>` 로 직접 받는다(안건 3 P10)
- **차단 범위 추가**: 6to4 `2002::/16`·Teredo `2001::/32`(IPv4 내장)가 문제되면 S1 목록에 행만 추가. 목록은 ip-policy.ts 한 곳
- **UA 변경**: 봇 UA 로 바꾸려면 fixture 12쌍을 새 UA 로 다시 받아 동등성을 재측정한 뒤 S8 갱신
- **상한 조정**: 2 MB·8 초·3 hop 은 상수 하나씩. 운영 로그(`truncated`·`timeout` 비율)로 조정
- **허용 포트**: 비표준 포트 쇼핑몰 요구가 생기면 S2 허용 목록에 추가(결정 변경)

### 결정일

2026-11-29 (사용자: 추천대로)

### 갱신 이력

- 2026-11-29 안건 1 최초 결정
- 2026-12-12 S10 구현 반영 — 주입 항목 `now` → `timeoutMs`(시간 상한은 `AbortSignal.timeout` 이라 시계 주입이 필요 없다), DNS 실패는 `upstream` 으로 분류. S8 요청 헤더는 기존 집합에서 `Accept-Encoding`·`Connection` 만 뺐다(undici 가 스스로 정한다)
- 2026-12-12 S1 범위 추가(사용자: 잡고 넘어간다) — tester 우회 시도 모음에서 S1 밖 특수 범위가 허용되는 것을 실측(`::127.0.0.1`·`2002:7f00:1::` 등). 전환 게이트웨이가 있는 망에서만 내부 IPv4 로 이어지지만 정상 사이트가 쓸 이유가 없어 범위째 차단. 문서용 범위(`192.0.2.0/24`·`198.51.100.0/24`·`203.0.113.0/24`·`2001:db8::/32`)는 라우팅되지 않아 넣지 않았다
- 2026-12-13 확장 지점(F20) 보강(보안 M-3, 사용자: 추천대로) — 서버의 외부 이미지 수신은 `safeFetchBytes` 하나, `next/image` 원격 최적화 금지. S2 의 DNS 없는 검사(프로토콜·userinfo·포트·이름 접미사·숫자 IP)를 함수 하나로 분리해 파서 `imageUrl` 검사(P10)와 같이 쓴다

## 안건 2 — HTML 파서 라이브러리 (F18)

### 결정

| # | 항목 | 결정 |
|---|---|---|
| H1 | 라이브러리 | **cheerio 1.2.0** (`^1.2.0`, lockfile 고정). 기존 파서(cheerio 1.1.2)와 같은 라이브러리·같은 API(`load`·`$()`·`.attr`·`.first`·`.text`·`.each`)로 셀렉터 40여 개를 그대로 이식한다 |
| H2 | 진입점 | 기본 진입점 `cheerio`(**parse5** 파서). `cheerio/slim`(htmlparser2 만) 은 쓰지 않는다 — 깨진 HTML 에서 두 파서의 트리가 달라 기존과 다른 결과가 날 수 있다. fixture 12쌍은 parse5 트리로 받은 정답 |
| H3 | 사용 범위 | DOM 질의만. **`fromURL`·`loadBuffer`·`stringStream`·`decodeStream` 금지** — 네트워크·인코딩 복호화는 safe-fetch(S3·S7)가 맡고 파서는 문자열만 받는다(함정 2 "외부 URL 직접 fetch" 재발 방지). 리뷰 체크 항목(ESLint 로 named import 단위 금지는 어색해 두지 않는다) |
| H4 | 타입·배치 | `@types/cheerio` 설치 안 함(1.x 자체 타입). import 는 `features/link-preview/server/parser/` 안에서만 — 서버 전용, 클라이언트 번들 무관 |
| H5 | 파싱 상한 (2026-12-12) | `load(html, { treeAdapter })` 에 cheerio 가 원래 쓰는 `parse5-htmlparser2-tree-adapter` 를 감싼 어댑터를 넘긴다. 요소를 넣을 부모의 깊이(문서 루트 = 1)가 **256** 이상이거나, 기존 형제 앞에 끼워 넣을(`insertBefore`, foster parenting) 부모의 자식이 **1000** 개 이상이거나, 트리에 넣은 노드(요소·주석 — 텍스트는 이웃과 합쳐져 세지 않는다)가 **10만** 개에 닿으면 그 자리에서 파싱을 멈추고 **그때까지 만든 트리**로 질의한다(`load(document)`). 앞부분(`<head>` 메타 등)은 그대로 읽고 뒷부분은 버린다. 응답·로그는 바뀌지 않는다(잘림은 정상 결과). **토크나이저(트리 전 단계)**: parse5 7.3.0 의 속성 이름 중복 검사를 parse5 8.1.1 과 같은 방식(65번째 새 이름부터 태그 단위 `Set`)으로 바꾸는 `pnpm patch` 를 적용한다(`v2/patches/parse5@7.3.0.patch`, 2026-12-13) |

### 확인한 사실 (2026-11-29)

① cheerio `latest` 1.2.0 — 2026-01-23 릴리스, MIT, `engines node >=20.18.1`. 1.1.2 → 1.2.0 변경: `.val()` 버튼 값·`.find()` 의 `:scope`·`isHtml` 런타임 검증 3건 — 우리 사용 API 와 무관. https://github.com/cheeriojs/cheerio/releases/tag/v1.2.0
② 기본 진입점은 parse5, `cheerio/slim` 은 htmlparser2 만 — 패키지 `exports`(`.`·`./slim`·`./utils`)와 `dist/esm/slim.js`("Alternative entry point … always uses htmlparser2") 확인. README: "wraps around parse5 for parsing HTML and can optionally use the forgiving htmlparser2". https://github.com/cheeriojs/cheerio#readme
③ 전이 의존 11개: parse5 ^7.3 · parse5-htmlparser2-tree-adapter · parse5-parser-stream · htmlparser2 ^10.1 · domhandler · domutils · dom-serializer · cheerio-select · encoding-sniffer · whatwg-mimetype · **undici ^7.19**(`fromURL` 용 — 안건 1 S3 의 undici 7 과 같은 메이저라 중복 설치 없음). `pnpm view cheerio@1.2.0 dependencies`
④ 대안 레지스트리 사실(`pnpm view`, 2026-11-29): htmlparser2 12.0.0(MIT, 관대한 비표준 파서, 셀렉터 없음) · node-html-parser 9.0.7(MIT, 비표준 트리·독자 `text`) · linkedom 0.18.15(ISC, **0.x** — 정식 버전 아님) · parse5 8.1.1(MIT, 표준 파서, 셀렉터 없음)
⑤ 기존 파서의 cheerio 사용: `load(html)` 1회, `$(selector)` 40여 개(속성·클래스·후손 셀렉터만, 가상 셀렉터 없음), `.attr` 27회·`.first` 20회·`.text` 11회 — `lib/services/url-metadata.ts` grep

⑥ (2026-12-12, H5) cheerio 1.2.0 `parseWithParse5` 는 `options.treeAdapter ?? htmlparser2 어댑터` — 넘긴 어댑터를 그대로 쓴다(`dist/commonjs/parsers/parse5-adapter.js`). `load` 는 문자열 대신 domhandler 노드(Document)도 받는다
⑦ (2026-12-12, H5) parse5 트리 구성은 열린 요소 깊이에 대해 제곱: 깊이 4천 54ms · 1.6만 833ms · 6.4만 12초(2MB 상한까지 채우면 분 단위). htmlparser2 모드도 제곱(6.4만 1.6초). `<table><div>` 반복은 깊이 4 인데 2MB 4.3초 — 어댑터 `insertBefore` 가 형제 목록을 `indexOf` 로 찾는다. 메인 로컬 측정(Node 24)
⑧ (2026-12-12, H5) 감싼 어댑터 시제품: 2MB 공격 패턴 14종(깊은 중첩·foster parenting·서식 요소 재구성·template·svg foreignObject 등) 모두 파싱 + 셀렉터 0.45초 안. 최악은 깊이 250 블록 반복(잘리지 않음, 0.43초). fixture 12쌍은 지금과 같은 트리, `insertBefore` 호출 0회. `<p><b id=1></p><p><b id=2></p>…` 는 텍스트상 깊이 2 인데 서식 요소 재구성으로 실제 트리가 수천 단계 — 미리 훑는 방식으로는 못 잡는다
⑨ (2026-12-12, H5 노드 수) 깊이·형제 상한 안에서도 서식 요소 재구성이 노드 수를 키운다: `<dd><b>` 반복 2MB → 요소 150만 개 · 힙 1.25GB · 0.6초(시간은 선형, 메모리가 문제). 노드 10만 상한이면 같은 입력이 힙 약 85MB · 파싱 50ms. 2MB 패턴 11종(`<dd><b>`·`<p><i>x</i></p>`·`<b id></p><p>`·`<li>`·`<option>`·주석 반복 등) 모두 파싱 + 셀렉터 1초 안. 메인 로컬 측정(Node 24, `--expose-gc`)

⑩ (2026-12-13, H5 보강 — security-reviewer H-A) parse5 7.3.0 `Tokenizer._leaveAttrName` 이 속성 이름 하나마다 `getTokenAttr` 로 그 태그의 속성 목록 전체를 훑는다 — 서로 다른 이름이 많은 한 태그에서 제곱: 200KB 1.3초 · 2MB 89~101초(이름이 같으면 6ms). 트리 어댑터 호출 전 단계라 H5 상한에 보이지 않는다. parse5 8.1.1(2026-11-07)은 같은 곳을 "65번째 새 이름부터 Set" 으로 고쳤다(`dist/tokenizer/index.js` `ATTR_NAME_SET_THRESHOLD = 64`). cheerio 1.2.0(`latest`)은 parse5 `^7.3.0`, `parse5-htmlparser2-tree-adapter` 7.1.0 은 parse5 `^7.0.0` 이라 8 로 올릴 수 없다. 패치 후 2MB 단일 태그 185ms, 태그 10개×200KB 116ms, 중복 속성은 처음 값만 남는 규칙 그대로(64 경계 앞뒤·태그 간 초기화 테스트)

### 이유

- F18 은 "유지" 처분(FEATURES)이고 동등성 확인 방법이 "fixture 세트에 대해 기존 구현과 같은 결과" 다. 파서 라이브러리를 바꾸면 트리·텍스트 추출 차이가 결함(안건 3)과 뒤섞여 "같은 결과" 판정이 흐려진다
- 쇼핑몰 HTML 은 자주 깨져 있다. parse5 는 브라우저와 같은 복구 규칙이라 기존과 같은 트리를 받고, fixture 밖 사이트에서도 기존 추출률을 기대할 수 있다
- 네트워크·인코딩을 파서에 주지 않으면 외부 요청 경로가 safe-fetch 하나로 남는다
- (H5) 파서는 외부 HTML(최대 2MB, S6)을 동기로 처리해 이벤트 루프를 막는다. 상한을 parse5 가 실제로 만드는 트리에서 재면 공격자가 만든 HTML 과 상한 판정이 어긋날 수 없다. 잘라도 앞부분은 남아 `<head>` 의 og 메타는 그대로 읽힌다(security-reviewer 2026-12-12 H-1 (c), 사용자: 깊이 검사 후 자르기)
- (H5) 256: 실제 페이지는 수십 단계(Lighthouse 경고 기준 32), 상한에서 2MB 최악 0.43초. 1000: foster parenting 은 깨진 테이블에서만 일어나고 fixture 는 0회
- (H5) 노드 10만: fixture 는 20개 미만, 실제 상품 페이지는 수천 개. Vercel 함수 메모리를 넘기면 인스턴스가 죽어 같은 인스턴스의 다른 요청까지 실패한다(security-reviewer 2026-12-12 메모리 증폭, 사용자: 10만)

### 기각된 대안

- htmlparser2 + css-select 직접 — 의존 수는 줄지만 트리가 달라 결함과 무관한 차이 발생, 셀렉터 래핑 코드를 새로 짠다
- node-html-parser — 빠르지만 비표준 트리·`text` 처리가 달라 fixture 재측정 필요
- linkedom — DOM 표준 API 는 매력이지만 0.x(의존성 기준 2 미달)
- parse5 직접 — 셀렉터가 없어 탐색 40여 개를 손으로 짜는 비용
- `cheerio/slim` — 메모리 이점은 있으나 파서가 바뀜(H2)
- `@types/cheerio` — 1.x 가 타입을 포함(기존 앱의 불필요 패키지)
- 정확 고정 `1.2.0` — prisma 처럼 사유(RC 태그)가 없다. 다른 패키지와 같은 캐럿 규칙
- (H5) 파싱 전 텍스트로 깊이 추정 — 처음 제안안. 서식 요소 재구성·raw text·foreign content·무시되는 닫는 태그 등 parse5 와 어긋나는 곳이 전부 우회로라, 막으려면 HTML5 트리 구성 규칙을 다시 구현해야 한다(⑧)
- (H5) 깊이 초과 시 빈 결과 — 단순하지만 비정상 페이지는 제목도 못 얻는다
- (H5) worker 시간 예산 — 알려지지 않은 CPU 문제까지 막지만 Next 번들링·Vercel 의 worker 파일 배포, 요청마다 시작 비용
- (H5) 입력 크기만 줄이기 — 깊이 6.4만은 313KB 로 충분해 단독으로는 해결이 안 된다
- (H5) htmlparser2(`cheerio/slim`) 로 교체 — 상수만 줄고 여전히 제곱(⑦), H2 위반
- (H5 토크나이저, 2026-12-13) worker_threads 로 파싱 + 시간 초과 시 terminate — 모르는 제곱 경로까지 막지만 위 worker 기각 사유 그대로. 알려진 원인은 업스트림이 고친 한 곳이라 패치가 더 작다 / 입력을 앞 N KB 로 줄이기 — 200KB 에서도 1.3초, 완화뿐 / 파싱 전 텍스트로 태그별 속성 수 세기 — 따옴표·상태가 parse5 와 어긋나면 우회(위 텍스트 추정 기각과 같은 이유) / pnpm `overrides` 로 parse5 8 강제 — cheerio·트리 어댑터가 7 을 전제, 메이저 불일치 위험

### 확장 지점

- (H5) 다른 CPU 문제가 발견되면 같은 어댑터에 상한을 추가한다. 어댑터로 못 잡는 종류면 worker 시간 예산을 다시 검토한다
- (H5) cheerio 가 `parse5-htmlparser2-tree-adapter` 메이저를 올리면 함께 올린다 — 두 버전이 갈리면 노드 타입이 어긋난다
- (H5 토크나이저) cheerio 가 parse5 8.1.1 이상으로 올라가면 `patches/parse5@7.3.0.patch` 와 `pnpm-workspace.yaml` 의 `patchedDependencies` 를 지운다. parse5 7.x 새 버전이 나오면 pnpm 이 패치 적용 실패로 설치를 멈춘다 — 그때 같은 수정을 다시 옮기거나 버전을 고정한다. 시간 예산 테스트(`time-budget.test.ts` 속성 이름 2건)가 패치가 빠진 상태를 잡는다
- 파서를 바꿔야 하면(예: 메모리) fixture 12쌍 + 안건 3 갱신 정답으로 재측정한 뒤 H1·H2 를 갱신한다. 파서 모듈은 `parseLinkPreview(html, url)` 순수 함수 뒤에 숨어 있어 호출자 변경 없음
- cheerio 2.x 가 나오면 릴리스 노트에서 `load`·`attr`·`text` 변경을 확인하고 fixture 테스트로 검증

### 결정일

2026-11-29 (사용자: 전부 1)

### 갱신 이력

- 2026-11-29 안건 2 최초 결정
- 2026-12-12 H5 파싱 상한 추가(사용자: 깊이 검사 후 자르기 → 실제 트리 측정 방식 승인) — security-reviewer H-1 (c)
- 2026-12-12 H5 노드 수 상한 10만 추가(사용자 결정) — 파서 메모리 증폭(⑨)
- 2026-12-13 H5 보강 — parse5 토크나이저 속성 이름 제곱(⑩)에 parse5 8.1.1 수정을 `pnpm patch` 로 적용(사용자: 추천안 B, security-reviewer H-A)

## 안건 3 — 기존 파서 결함 16개 처리 (F18)

> 결함 번호는 `v2/src/features/link-preview/server/__fixtures__/README.md` "기존 파서에서 관찰한 결함" 의 번호다.

### 결정

원칙: **살리는 것은 셀렉터와 우선순위(도메인 노하우)이고 결함은 살리지 않는다.** 16개 전부 고치거나 이미 다른 결정으로 해결됐다. 고치는 항목마다 코드 커밋 + fixture 정답 갱신 커밋을 쌍으로 남기고, 정답 갱신 커밋 메시지에 아래 번호(P1~P11)를 적는다. P12~P14 는 이후 추가한 항목이다.

| # | 결함 | 결정 |
|---|---|---|
| P1 | 1·2·4 가격 형식·`원` 소실·유럽식 콤마 | 파서 출력을 `{ price, currency }` 로 분리한다(data-model D5). **통화**: ISO 4217 코드(JSON-LD `priceCurrency`·`product:price:currency`, 대문자 3글자)는 그대로 / `원`·`₩` → `KRW` / `€` → `EUR` / `£` → `GBP` / **`$` → `USD`, `¥` → `JPY` 로 가정** / 기호·코드가 없으면 `currency: null`. **숫자**: 천 단위 구분자를 뺀 Decimal 문자열. `,` 와 `.` 이 둘 다 있으면 뒤에 오는 것이 소수점(`1,299.50`·`1.299,50` → `1299.50`). **쉼표만**: 쉼표가 하나이고 뒤가 정확히 2자리일 때만 소수점(`19,99` → `19.99`), 그 밖은 전부 천 단위로 뺀다(`29,900` → `29900`, `19,9` → `199`). **점만**: `1~9` 로 시작하는 세 자리 묶음이면 천 단위(`12.000` → `12000`, `1.299.000`), 아니고 점이 하나면 소수점(`12.5`·`19.9`·`0.500`), 묶음이 아닌데 점이 여럿이면 못 읽음(`1.2.3`). **둘 다 있을 때 소수점 앞**은 반대쪽 구분자의 천 단위 묶음(세 자리, 인도식 `1,29,999` 포함)이어야 하고 아니면 못 읽음(`1,299.50.25`·`1,2.3,4`·`1,2345.00` → null) — 셀렉터 텍스트에 다른 숫자가 붙었을 때 큰 오값 대신 가격 없음. 쉼표와 점이 다른 이유: 점 하나 + 1·3자리(`12.5`·`0.999`)는 영미식 소수가 흔하고, 쉼표 하나 + 3자리는 천 단위가 흔하다. 숫자를 못 읽으면 `price`·`currency` 둘 다 null |
| P2 | (P1 에 따른 D5 갱신) 통화를 못 정한 가격 | **숫자는 살리고 `currency` 만 null** — `data-price="12000"`, 숫자와 `원` 이 다른 요소에 있는 한국 쇼핑몰 패턴에서 가격을 버리지 않는다. data-model D5 의 "못 정하면 둘 다 null" 을 "숫자를 못 정하면 둘 다 null, 통화만 못 정하면 `currency` 만 null" 로 바꾼다(컬럼은 이미 각각 nullable — 스키마 변경 없음) |
| P3 | 3 가격 범위 | **첫 값(최저가)** 을 쓴다 — `₩45,000 ~ ₩52,000` → `45000`·`KRW`. JSON-LD `AggregateOffer` 는 `lowPrice` 를 같은 규칙으로 읽는다(기존에는 못 읽었다) |
| P4 | 5 JSON-LD `@graph` 미지원 | 루트 배열과 같은 방식으로 `@graph` 배열 안도 순회해 `Product`·`Offer` 를 찾는다 |
| P5 | 6 microdata `content` 무시 | `[itemprop=…]` 은 **`content` 속성 → 텍스트** 순으로 읽는다(가격·설명·이름. 이미지는 기존대로 `content`) |
| P6 | 7 엔티티 이중 디코드 | `cleanText` 의 수동 엔티티 치환(`&amp;`·`&lt;`·`&gt;`·`&quot;`·`&#39;`·`&nbsp;`)을 없앤다. cheerio 가 한 번 디코드한 값이 최종이다. 공백 정리(연속 공백·줄바꿈·NBSP → 공백 하나, trim)는 유지 |
| P7 | 8 siteName 미정리 | siteName 에도 P6 의 공백 정리를 적용한다. `twitter:site`(계정 핸들)는 후보에서 **제외** — `og:site_name` → `application-name` → 호스트명 |
| P8 | 9 빈 결과 | 제목·설명·이미지가 전부 없어도 **`200 { data }`** — `title`·`description`·`imageUrl`·`price`·`currency` 는 `null`, `url`·`siteName` 은 채운다. "자동으로 못 채움" 은 화면이 null 로 판별해 직접 입력을 안내한다. 같은 URL 재요청(3회)은 안건 1 S6 으로 이미 없다 |
| P9 | 10 이미지 선택이 우연 | 메타 태그(`og:image`·`og:image:secure_url`·`twitter:image`·`twitter:image:src`·`[itemprop="image"]`·`link[rel="image_src"]`)와 **상품 셀렉터**(`img[class*="product"]…`·`img.product-image`·`.product-img img`·`img[alt][src*="product"]`)까지만 쓴다. 범용 fallback 2개 — **첫 `img[alt]`(srcset·src), 첫 `img`** — 는 제거. 못 찾으면 `imageUrl: null` |
| P10 | 11 프로토콜 상대 경로 `https:` 고정 | 이미지 URL 은 전부 `new URL(src, pageUrl)` 로 해석한다(`//host`·`/path`·상대 경로 한 규칙. `pageUrl` 은 safe-fetch 의 `finalUrl`). 해석 결과가 `http:`·`https:` 가 아니면(`data:`·`blob:` 등) 그 후보는 건너뛰고 다음 후보로. **보강(2026-12-13, 보안 M-3)**: 해석한 URL 이 `HTTP_URL_MAX`(2,048 자)를 넘거나 안건 1 의 DNS 없는 검사(S2 userinfo·포트·이름 접미사, 숫자 IP 는 S1)에 걸려도 같은 방식으로 건너뛴다. DNS 해석 결과는 보지 않는다 — 이 값은 브라우저가 받고, 서버가 받을 때(F20)는 `safeFetchBytes` 가 S3 까지 다시 본다 |
| P11 | 12 srcset 비교 | `w` 디스크립터끼리, `x` 디스크립터끼리만 비교한다. `w` 후보가 하나라도 있으면 `w` 최대, 없으면 `x` 최대, 디스크립터가 없으면 `1x`. 고른 후보는 P10 으로 해석 |
| P12 | (추가) microdata 통화 | `[itemprop="price"·"lowPrice"·"highPrice"]` 로 가격을 읽을 때 `[itemprop="priceCurrency"]`(`content` → 텍스트)를 통화로 쓴다. 같은 `itemscope` 안의 것 우선, 없으면 문서의 첫 번째. 가격 텍스트의 기호보다 우선(P1 의 JSON-LD·메타와 같은 규칙). 다른 셀렉터 가격에는 쓰지 않는다 |
| P13 | (추가, 보안 L-1) 응답 값의 길이·정밀도 | ① **텍스트 상한**(코드 포인트 기준, 공백 정리 뒤): `title` 200 · `description` 1000 · `siteName` 100. 넘으면 상한에서 **자르기만** 하고(끝 공백 제거) `…` 는 붙이지 않는다 — 말줄임은 화면이 CSS(`line-clamp`·`text-overflow: ellipsis`)로 한다(화면 작업, 사용자 담당). ② **가격 소수부**: 3자리 이상이면 **2자리로 반올림**(0.5 는 올림 — Postgres `numeric(14,2)` 저장 반올림과 같은 값). 올림으로 정수부가 12자리를 넘으면 가격 없음. 2자리 이하는 그대로(`1299.5`). ③ **최종 주소**: 리다이렉트를 따라간 `url` 이 `HTTP_URL_MAX`(2,048 자)를 넘으면 응답 `url` 은 **사용자가 입력한 주소**로 대신한다(이미지 해석 기준은 그대로 최종 주소). `imageUrl` 은 P10 보강에서 이미 2,048 자 |
| P14 | (추가, 보안 L-2) 보이지 않는 문자 | `cleanText`(제목·설명·사이트명)가 공백 정리 **전에** 지운다: 제어 문자(C0 `U+0000–001F`·`U+007F`·C1 `U+0080–009F` — 단 `\t\n\v\f\r` 은 지금처럼 공백, `U+0085`(NEL) 도 공백) · bidi 제어 12자(`U+061C` ALM · `U+200E` LRM · `U+200F` RLM · `U+202A–202E` LRE·RLE·PDF·LRO·RLO · `U+2066–2069` LRI·RLI·FSI·PDI) · 제로폭 `U+200B`(ZWSP) · `U+2060`(WJ) · `U+FEFF`(BOM) · **(2026-12-13 보강)** 한글 채움 문자 `U+115F`·`U+1160`·`U+3164`·`U+FFA0`(빈칸처럼 보여 "비어 보이는 제목"을 만든다) · 소프트 하이픈 `U+00AD` · 보이지 않는 연산자 `U+2061–2064` · 폐기된 서식 `U+206A–206F` · 주석 서식 `U+FFF9–FFFB` · 몽골어 모음 구분자 `U+180E` · 태그 문자 `U+E0001`·`U+E0020–E007F`(텍스트 숨기기) — 단 **지역 깃발 이모지**(`U+1F3F4` + 태그 글자·숫자 + `U+E007F`, 잉글랜드·스코틀랜드·웨일스) 안의 태그 문자는 남긴다. **남긴다**: `U+200D`(ZWJ — 합성 이모지) · `U+200C`(ZWNJ — 페르시아어·인도 문자). 화면은 이 값을 텍스트 노드로만 넣는다(`dangerouslySetInnerHTML` 금지 — 화면 작업, 사용자 담당) |
| P15 | (추가, 리뷰 2026-12-13) 공백·보이지 않는 문자뿐인 후보 | 제목·설명도 **후보마다 `cleanText` 를 먼저 하고** 비면 다음 후보로 넘어간다 — siteName(P7)과 같은 규칙. `og:title` 이 `"   "`·`"&#x202E;&#x200B;"` 여도 `<title>` 을 본다. 모두 비면 키가 없고 DTO 는 `null`(P8). 길이 상한(P13)은 고른 값에 건다 |
| — | 13 Content-Type · 14 재시도 · 15 SSRF 검사 중복 | 안건 1 로 해결(S7 · S6 · S1~S4). 파서는 네트워크를 모른다(H3) |
| — | 16 응답 모양 | `decisions/api-response.md` 로 해결. `LinkPreviewDto { url, title, description, imageUrl, siteName, price, currency }` — 값이 없으면 `null`, 키 생략 없음 |

### 확인한 사실 (2026-12-12)

① 기존 파서(`lib/services/url-metadata.ts`) 코드 확인 — 이미지 후보 16단계 중 마지막 3단계가 `extractBestImageFromSrcset($('img[alt]').first())`·`$('img[alt]').first().attr('src')`·`$('img').first().attr('src')`(P9 제거 대상). `resolveUrl` 은 `//` 를 `'https:' +` 로 붙인다(P10). `cleanPriceText` 정규식은 `[₩$€£¥¢]` 만 통화로 본다(P1). `extractPriceFromJsonLd` 는 루트 배열·`Product.offers`(배열이면 첫 원소)·`Offer` 만 본다(P3·P4). siteName 은 `cleanText` 를 거치지 않는다(P7)
② fixture 12쌍 중 P9 로 결과가 바뀌는 것은 없다 — `coupang-like` 의 이미지는 `img[alt][src*="product"]`(상품 셀렉터, 유지)에서 나온다
③ `WishlistItem.price Decimal? @db.Decimal(14,2)`·`currency String? @db.Char(3)` 은 각각 nullable(data-model D5) — P2 는 스키마 변경이 아니다

### 이유

- F18 이 "유지" 인 근거는 쇼핑몰 셀렉터·추출 우선순위다. 결함까지 옮길 이유가 없고, v2 는 코드를 새로 쓰므로 고치는 비용이 따로 들지 않는다. fixture 가 있어 "의도한 변경" 과 "회귀" 를 정답 갱신 커밋으로 구분할 수 있다
- (P8) 자동 채움이 실패해도 사용자는 직접 입력해 아이템을 추가할 수 있어야 한다. 대상 사이트는 정상 응답했으므로 에러가 아니고, "일부만 추출" 과 같은 흐름으로 처리하는 편이 화면 분기가 하나로 준다
- (P3) 위시리스트의 가격은 "대략 얼마" 를 보여주는 값이고 폼에서 고칠 수 있다
- (P9) 첫 `img` 는 로고·배너·추적 픽셀인 경우가 많다. 틀린 이미지는 없는 것보다 나쁘다(공유 페이지에 그대로 노출). 없으면 직접 올린다(F20)
- (P10 보강) `imageUrl` 은 사용자 화면과 공유 페이지 방문자의 브라우저가 그대로 요청한다. 내부 주소면 방문자 브라우저가 자기 내부망(공유기 등)에 요청을 보내고, userinfo 는 비밀번호를 화면·DB 에 옮긴다. 서버가 나중에 받아 올 때(F20) 거부될 URL 을 미리보기에서 보여주지 않도록 safe-fetch 와 같은 규칙을 쓴다
- (P13) 상한이 없으면 og:title 하나로 응답이 최대 약 2 MB 가 된다(S5 본문 상한). 제목 200·설명 1000 은 기존 앱 아이템 폼 한도(`lib/validations/wishlist.ts`)와 같아, 미리보기로 채운 값이 저장 검증에서 걸리지 않는다. `…` 를 데이터에 넣으면 저장된 값에 남으므로 표시 쪽에서 줄인다. 가격 반올림은 미리보기에 보인 값과 저장된 값을 같게 한다. 최종 주소는 저장 규칙(`httpUrl`, 2,048 자)에 걸리면 안 되고, 입력 주소로도 같은 상품에 닿는다
- (P14) bidi 제어로 글자 순서를 뒤집어 보이게 하거나(`RLO` + `gpj.exe`), 제로폭 문자로 같아 보이는 다른 문자열을 만들 수 있다. 미리보기 값은 공유 페이지에 그대로 나간다. 지울 문자를 목록으로 정한 것은 정상 텍스트(합성 이모지·페르시아어)를 깨지 않기 위해서다
- (P1·P2) 통화를 엄격하게 요구하면 한국 쇼핑몰에서 가장 흔한 "숫자만 있는 가격" 이 전부 사라진다. `$`·`¥` 는 틀릴 수 있지만 다수 사례에 맞고 사용자가 고칠 수 있다

### 기각된 대안

- (P8) `404 NOT_FOUND` — 링크가 없는 것처럼 읽힌다. api-response R4 의 404 는 저장된 리소스용. "제목만 없음" 과의 경계가 인위적
- (P8) `502 UPSTREAM_FAILED` — 대상 사이트는 성공했다. 재시도 대상 코드라 화면이 다시 시도를 권하게 되는데 결과는 같다
- (P3) 범위면 `null` — 옵션 상품이 전부 가격 없음
- (P3) 범위 둘 다 저장(`priceMax`) — D5 변경·마이그레이션·표시 규칙까지 범위가 커진다
- (P9) 기존 fallback 전부 유지 — 엉뚱한 이미지 노출
- (P9) 메타 태그만 — OG 없는 쇼핑몰에서 이미지를 못 뽑는다. "유지" 의 근거인 셀렉터를 버린다
- (P1) 모호한 기호(`$`·`¥`)는 통화 null — 해외 쇼핑몰 대부분이 통화 없음이 된다
- (P2) D5 그대로(둘 다 null) — 숫자만 있는 가격이 전부 사라진다
- 페이지 문맥(`.kr` 도메인·`<html lang>`·`og:locale`)으로 통화 추정 — 규칙이 늘고 틀렸을 때 설명하기 어렵다. 확장 지점으로만 남긴다
- (P10 보강) 미리보기 시점에 이미지 호스트 DNS 해석까지(`checkHost` 전체) — 후보마다 DNS 지연이 붙고, 나중에 DNS 를 바꾸면(재바인딩) 뚫려 보장이 되지 않는다. 진짜 방어선은 서버가 받는 시점(S3 접속 고정)
- (P10 보강) 문서만 갱신 — 내부 주소·userinfo URL 이 계속 방문자 브라우저로 나간다
- (P13) 데이터에 `…` 를 붙임 — 저장 값에 남고, 화면 폭마다 줄일 길이가 달라 서버가 정할 일이 아니다
- (P13) 상한을 넉넉히(500·5000·200) — 미리보기 값이 저장 한도를 넘는 경우가 생긴다
- (P13) 소수부 2자리 초과면 가격 null — 3자리 소수 통화(KWD 등)·`1299.500` 표기 가격이 사라진다. 버림 — 저장 반올림과 값이 어긋난다
- (P13) 최종 주소가 길면 502 — 대상 사이트는 성공했다. 단축 URL(외부 서비스·자체 `/r/{id}`) — 외부는 주소 유출(Microlink 기각과 같은 이유), 자체는 테이블·공개 리다이렉트 경로·열린 리다이렉트 방어가 필요하고 긴 원래 주소는 어차피 저장해야 한다
- (P14) 유니코드 서식 분류 전체(`\p{Cf}`+`\p{Cc}`) — 규칙은 짧지만 ZWJ 가 지워져 합성 이모지(👨‍👩‍👧)가 낱자로 갈라지고, ZWNJ 로 쓰는 페르시아어 표기가 바뀌고, 태그 문자로 만든 지역 깃발 이모지가 깨진다
- (P14) bidi 제어만 — 제로폭·제어 문자가 남아 같아 보이는 다른 문자열·화면의 이상한 기호가 남는다
- (P10 보강) 걸린 후보면 `imageUrl: null` 로 끝냄 — 스킴 규칙과 처리가 달라진다. 다음 후보가 정상일 수 있다

### 확장 지점

- JSON-LD `Product.image` 를 이미지 후보로 추가(새 동작 — fixture 를 먼저 추가한 뒤)
- 통화 추정 강화: `$`·`¥`·기호 없음에 페이지 문맥을 쓰려면 P1 표에 규칙 행을 추가한다. 변환은 가격 모듈 한 곳
- 통화가 null 인 가격의 화면 표시(숫자만 / 통화 선택 입력)는 F19 화면에서 정한다
- JSON-LD `@type` 이 배열(`["Product", …]`)인 경우, `<base href>` 는 필요해지면 fixture 추가 후 지원
- (P10 보강) 아이템 저장 API(Phase 4)는 클라이언트가 `imageUrl` 을 직접 보낼 수 있다 — 저장 스키마에도 같은 DNS 없는 검사를 건다(todo)

### 결정일

2026-12-12 (사용자: 추천대로 — 빈 결과 200·범위 첫 값·범용 이미지 fallback 제거·통화 가정 + 숫자 유지)

### 갱신 이력

- 2026-12-12 안건 3 최초 결정
- 2026-12-12 P12 추가(사용자: 읽는다) — P1·P2 구현 뒤 `price-data-attribute` 의 통화가 비는 것을 발견. 정답 1개 갱신
- 2026-12-12 URL 길이 상한 2048 자(`shared/lib/validation` `HTTP_URL_MAX`) 사용자 확인 — 값은 유지. 화면에 표시할 때는 전체를 보여주지 않고 줄이거나 도메인만 보여준다(화면 작업, 사용자 담당)
- 2026-12-13 P10 보강(보안 M-3, 사용자: 추천대로 — A안) — 이미지 후보에 길이 상한·DNS 없는 safe-fetch 검사. 걸린 후보는 건너뛴다
- 2026-12-13 P13 추가(보안 L-1, 사용자: 텍스트는 자르고 말줄임은 화면에서 · 가격 2자리 반올림 · 긴 최종 주소는 입력 주소로(단축 URL 은 질문 후 기각))
- 2026-12-13 P14 추가(보안 L-2, 사용자: 목록 방식 — ZWJ·ZWNJ 유지)
- 2026-12-13 P1 숫자 규칙 문구를 구현에 맞춤(리뷰 L1, 사용자: 추천대로 — 동작 변경 없음) — 처음 문구("하나만 있으면 뒤 2자리일 때만 소수점")는 점에 대해 구현과 달랐다(`12.5` 를 문구는 천 단위, 구현은 소수). 구현 쪽이 P13 예시(`1299.5`)와 맞다
- 2026-12-13 P1 구분자 뒤섞임 → null(리뷰 L2, 사용자: 추천대로) — 이전에는 둘 다 있을 때 마지막 것만 소수점으로 보고 나머지를 전부 지워 `1,299.50.25` → `129950.25`
- 2026-12-13 P14 보강(security-reviewer 재검토 L-b 실측, 사용자: 추천대로 — 목록 방식 유지 + 문자 추가, 지역 깃발의 태그 문자는 유지). 기각: `\p{Cf}` 전체에서 ZWJ·ZWNJ 만 빼기 — 아랍어 숫자 기호(`U+0600–0605`) 등 표시되는 서식 문자와 지역 깃발까지 지운다. 추가하지 않은 것(표시 영향 없음, 재검토 목록): `U+034F`·`U+17B4–17B5`·`U+1D173–1D17A`·`U+1BCA0–1BCA3`
- 2026-12-13 P15 추가(사용자: 지금 고친다 — 리뷰 Info 4·security-reviewer Info 8, migrator-todo 의 기존 발견) — 원본 문자열로 `||` 후보를 고른 뒤 정리해 `""` 가 나가던 문제

## 안건 4 — 요청 빈도 제한의 코드 측 범위 (F12)

### 결정

| # | 항목 | 결정 |
|---|---|---|
| R1 | `/api/link-previews` 코드 측 제한 | **둔다 — 사용자별.** `POST /api/link-previews` 는 사용자 한 명당 **60 초 고정 창에 20 회**. 키는 내부 사용자 ID(`link-preview:{userId}`), IP 는 쓰지 않는다. 순서: Route Handler Zod 파싱 → 서비스 `requireUser` → **제한 소비** → safe-fetch. 차단 URL·대상 사이트 실패도 1회로 센다(탐색 시도를 세기 위해). 잘못된 body(400)와 비로그인(401)은 세지 않는다. 창·횟수는 상수 한 곳 |
| R2 | 초과 응답 | `429` `{ error: { code: 'RATE_LIMITED', message } }` + **`Retry-After: {초}`**(창이 끝날 때까지 남은 시간, 올림). 응답 헬퍼·`AppError` 경유(error-handling E1) |
| R3 | 저장소 | **Postgres 전용 테이블 1개**(키·창 시작 시각·횟수). 한 문장 `INSERT … ON CONFLICT (key) DO UPDATE … RETURNING` 으로 원자적으로 센다(창이 지났으면 1 로 초기화, 아니면 +1) — 요청당 쿼리 1회, 경쟁 조건 없음. 행은 키마다 하나가 제자리에서 갱신되므로 정리 작업이 없다. Better Auth 의 `rate_limits` 테이블과 **공유하지 않는다**(Better Auth 가 자기 창 기준으로 오래된 행을 지운다 — 사실 ②). 테이블·모델 이름은 구현 때 확정 |
| R4 | 인터페이스 | 호출부는 `consume(key, rule) → { allowed, retryAfterSeconds }` 인터페이스에만 의존하고 Postgres 구현체를 주입한다(tech-stack 확장 지점 "저장소를 바꿀 때 구현체만 교체"). 테스트는 메모리 구현체·가짜 시계로 |
| R5 | Better Auth 제한 | `rateLimit: { storage: 'database' }`. 창·횟수는 **Better Auth 기본값 유지**(10 초 100 회, `/sign-in*` 10 초 3 회 — 사실 ①). `RateLimit` 모델(`key` unique · `count` Int · `lastRequest` BigInt, PK 는 D3 규칙) + `@@map("rate_limits")` + 마이그레이션·down.sql. `/api/auth/*` 에만 적용된다 |
| R6 | 429 형식이 셋 | ① 우리 코드(R2) — 우리 스키마 ② Better Auth — `{ message }` + `X-Retry-After`(api-response 의 `/api/auth/*` 예외에 포함) ③ Vercel WAF — 본문 형식 문서에 없음. **클라이언트 계약: 본문과 상관없이 HTTP 429 면 `RATE_LIMITED` 로 다룬다**(본문이 우리 스키마가 아니어도). `Retry-After` 는 있으면 쓰고 없으면 일반 안내 |
| R7 | Vercel WAF | tech-stack 그대로 — 규칙 1개, 조건 `Request Path Equals /api/link-previews`, 키 IP, 고정 창. 수치는 첫 배포 때 사용자가 등록하며 **R1 보다 느슨하게**(같은 IP 를 여러 사용자가 쓴다 — 사무실·통신사 NAT). WAF 는 비로그인 대량 요청·IP 단위 폭주를, R1 은 계정 단위 남용을 맡는다 |
| R8 | 클라이언트 IP 확인 | Better Auth 는 기본으로 `x-forwarded-for` 를 읽고, 값이 여러 개거나 없으면 IP 를 못 구해 **모든 요청이 한 버킷을 공유**한다(사실 ③). Vercel 은 이 헤더를 덮어쓴다(사실 ⑤). 첫 배포 직후 경고 로그 `Rate limiting could not determine a client IP` 가 없는지 확인하고, 있으면 `advanced.ipAddress.ipAddressHeaders` 를 조정한다. 운영 빌드를 프록시 없이 띄우는 E2E 서버도 같은 상태가 되므로 F12 구현 때 E2E 영향을 확인한다. **2026-12-13 보강(security-reviewer M-2, 사용자: A안)**: ① `advanced.ipAddress.ipAddressHeaders: ['x-forwarded-for']` 를 코드에 명시(동작 불변 — 기본값을 이유와 함께 고정) ② 헤더 판정을 통합 테스트로 고정(주소 1개 → IP 별 버킷, 여러 개·다른 헤더 → 신뢰 안 함, 운영 모드에서 못 구하면 공유 버킷) ③ SDK 경고 `Rate limiting could not determine a client IP` 를 warn 줄이 아니라 `logger.unexpected` 로 올려 Sentry 이벤트가 되게 한다 — 배포 뒤 누가 로그를 읽지 않아도 첫 요청에서 알린다 |

### 확인한 사실 (2026-12-12)

① Better Auth 1.7.27 소스 `better-auth/dist/context/create-context.mjs` — `enabled: options.rateLimit?.enabled ?? isProduction`, `window … || 10`, `max … || 100`, `storage … || (secondaryStorage ? 'secondary-storage' : 'memory')`. `dist/api/rate-limiter/index.mjs` — 기본 특수 규칙: `/sign-in`·`/sign-up`·`/change-password`·`/change-email` 로 시작하면 10 초 3 회, 비밀번호 재설정·인증 메일류는 60 초 3 회. 키는 `createRateLimitKey(ip, path)` = `{ip}|{path}`. 초과 응답은 `429` `{ "message": "Too many requests. Please try again later." }` + 헤더 `X-Retry-After`. 인증 핸들러의 요청 단계(`onRequestRateLimit`)에서만 돈다 — 다른 Route Handler 에 재사용할 공개 API 가 아니다
② 같은 파일 DB 저장 구현 — 모델 `rateLimit`, 요청마다 `findMany`(key) 1회 + `incrementOne` 또는 `create` 1회. 창이 지난 키를 초기화할 때 `deleteMany(lastRequest < now − 가장 긴 창)` 으로 오래된 행을 지운다. 테이블 정의는 `@better-auth/core/dist/db/get-tables.mjs` — `key`(string, unique, required) · `count`(number) · `lastRequest`(number, bigint), `storage === 'database'` 일 때만 스키마에 포함
③ `@better-auth/core/dist/utils/ip.mjs` — 기본 헤더 `['x-forwarded-for']`. `trustedProxies` 가 없으면 **주소가 정확히 1개일 때만** 신뢰, 아니면 `null`. 개발·테스트 환경은 `127.0.0.1` 로 대체, 그 외에 `null` 이면 키가 `no-trusted-ip|{path}` 한 개가 되고 경고 로그 1회
④ Vercel WAF 빈도 제한(Hobby): 규칙 프로젝트당 1개(커스텀 규칙 3개 안), 허용 요청 100만, 창 10 초~10 분, 고정 창만, 키는 IP·JA4 Digest 만(사용자 ID 불가). 조건에 `Request Path Equals` 사용 가능. 기본 동작 429, Log·Deny(403)·Challenge 선택 가능. 429 본문 형식·`Retry-After` 헤더는 문서에 없음. https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting (2026-08-28 갱신)
⑤ Vercel 요청 헤더: `x-forwarded-for` 는 "The public IP address of the client", Vercel 이 덮어쓰고 외부 값을 전달하지 않는다(위조 방지). `x-real-ip`·`x-vercel-forwarded-for` 는 같은 값. "항상 주소 1개" 라는 문장은 없다 — R8 로 확인. https://vercel.com/docs/headers/request-headers
⑥ 기존 앱: `/api/metadata` 에 IP 당 60 초 10 회, 인메모리 `Map`(`lib/rate-limit.ts`, AUDIT M4 — 서버리스 인스턴스마다 분리, `x-forwarded-for` 첫 값 신뢰), 초과 시 `{ error: 'Rate limit exceeded…' }` 429
⑦ v2 는 `session.cookieCache` 를 껐다(`server/auth.ts`) — 로그인 필수 경로는 요청마다 세션 조회로 이미 DB 를 한 번 다녀온다

### 이유

- `/api/link-previews` 는 서버가 사용자가 준 주소로 **바깥에 요청을 내보내는 유일한 경로**다. WAF 는 IP 만 세므로 계정 하나로 IP 를 바꿔 가며 보내는 요청을 못 막고, 규칙 등록 전·Vercel 밖(로컬·다른 호스팅)에서는 아예 없다. 코드 측 제한은 어디서 돌든 같이 따라간다
- FEATURES F12 는 "개선" 이고 동등성 확인 방법이 "단위: 한도 초과 시 429 + 에러 스키마" 다. 기존 앱에 있던 제한을 코드에서 없애면 확인할 대상이 없다
- tech-stack 이 Postgres 구현을 기각한 이유는 "요청마다 DB 왕복·Neon 컴퓨트" 였다. 이 경로는 로그인 필수라 이미 세션 조회로 DB 가 깨어 있고(사실 ⑦), 추가는 한 문장 1회다. 제한 대상도 이 한 경로뿐이라 기각 사유가 가리킨 "모든 요청에 DB 왕복" 과 규모가 다르다
- 20 회/분: 기존 10 회는 링크를 연달아 붙여 넣는 생성 흐름(완료 기준 10 — 로그인 후 첫 공유 3분)에서 걸릴 수 있다. 3 초에 한 번은 사람 손으로 닿기 어렵고 스크립트는 막는다
- 429 가 세 군데서 서로 다른 본문으로 올 수 있으므로 클라이언트 판정을 상태 코드 하나로 둔다

### 기각된 대안

- 코드 측 제한 없음(WAF 만) — 계정 단위 남용·WAF 미등록 구간 무방비, F12 동등성 확인 불가
- Upstash Redis — tech-stack 기각 그대로(서비스·환경변수 추가). 트래픽이 늘면 R4 인터페이스 뒤에서 교체
- 인메모리 — 서버리스에서 무효(AUDIT M4)
- Better Auth `rate_limits` 테이블 공유 — Better Auth 의 정리 쿼리가 우리 행을 지울 수 있고, 내부 구현에 묶인다
- Better Auth 제한기를 우리 Route Handler 에 재사용 — 공개 API 가 아니고 키가 IP·경로 고정
- IP 기준 코드 측 제한(기존) — IP 판정은 WAF 가 더 정확히 한다. 로그인 필수 경로는 사용자 ID 가 더 정확한 주체
- 분당 10 회(기존 값) — 생성 흐름에서 정상 사용자가 걸릴 수 있다 / 분당 30 회 — 남용 방지 효과가 약하다
- 슬라이딩 창·토큰 버킷 — 한 문장 upsert 로 끝나는 고정 창보다 복잡하고, 이 규모에서 창 경계의 순간 2배 허용은 문제되지 않는다
- (R8 보강) `x-vercel-forwarded-for` 를 먼저 읽기 — Vercel 문서에 클라이언트 값을 덮어쓴다는 문장이 없다. 위조할 수 있으면 사용자별 제한이 무력화돼 공유 버킷보다 나쁘다
- (R8 보강) 로그인 규칙 완화(공유 버킷일 때 잠금 범위 축소) — 여전히 잠글 수 있고 Better Auth 기본 규칙에서 벗어난다. 알림으로 바로 고치는 쪽을 택했다
- (R8 보강) 배포 후 로그 확인만 — 누군가 로그를 읽어야 발견된다

### 확장 지점

- 한도 조정: 상수 하나. 한 번에 여러 링크를 붙여 넣는 화면이 생기면 그 흐름에 맞춰 올린다
- 다른 경로에 제한 추가(문의 작성 F30 등): 같은 인터페이스·같은 테이블에 키 접두사만 다르게
- 저장소 교체(Upstash 등): R4 구현체만 교체
- Better Auth 경로별 규칙: `rateLimit.customRules` 로 조정(예: `/get-session` 완화)
- WAF 수치·동작: Vercel 대시보드에서(코드 변경 없음)
- (R8) Vercel 앞에 프록시(Cloudflare 등)를 두면 `x-forwarded-for` 가 바뀔 수 있다 — 그때 `trustedProxies`·`x-vercel-forwarded-for` 를 다시 검토한다

### 결정일

2026-12-12 (사용자: A2·B2 — 사용자별 DB 카운터, 분당 20 회)

### 갱신 이력

- 2026-12-12 안건 4 최초 결정. tech-stack 의 "Postgres 자체 구현" 기각을 `/api/link-previews` 한 경로에 한해 변경
- 2026-12-12 R3 구현 확정 — 테이블 `request_rate_limits`(모델 `RequestRateLimit`: `key` unique · `windowStart` · `count`, PK 는 UUID v7 을 `node:crypto` `randomUUIDv7` 로 생성). 인터페이스 `shared/lib/rate-limit`, 구현 `server/rate-limiter`. R2 의 `Retry-After` 는 `AppError` 의 `retryAfterSeconds` → 응답 헬퍼. 남은 초는 [1, 창 길이] 로 보정
- 2026-12-13 R8 보강(security-reviewer M-2, 사용자: A안 — 헤더 명시·판정 테스트·IP 실패 경고를 Sentry 로)

## 안건 5 — 대상 사이트 요청 실패 로그 (서비스)

### 결정

| # | 항목 | 결정 |
|---|---|---|
| L1 | 남기는 것 | safe-fetch 가 실패를 돌려줄 때마다 `warn` 한 줄: 이벤트 `link_preview.fetch_failed`, `host`(입력 URL 의 **호스트명만**), `code`(safe-fetch 실패 종류 — `blocked`·`timeout`·`upstream`·`unsupported-type`·`redirect-limit`), `status`(대상의 HTTP 상태, 있을 때만) |
| L2 | 남기지 않는 것 | **사용자 ID**, 경로·쿼리·포트·userinfo, 요청 ID. 사용자 식별자와 호스트명을 같은 줄에 두지 않는다 |
| L3 | 차단된 주소 | 예외 없이 같은 형태로 남긴다(`code: 'blocked'`). 어느 규칙에 걸렸는지는 L6 대로 같은 줄에 붙인다(2026-12-13 변경 — 이전: 여기에도 없음) |
| L4 | 성공 | 남기지 않는다 |
| L5 | 차단 응답 | 400 `VALIDATION_FAILED` + `details [{ path: 'url', code: 'not_allowed' }]` — 형식 오류(`invalid_format`)와 구분해 화면이 다른 문구를 쓸 수 있게 한다. 400 과 502 의 차이로 차단 여부는 이미 드러나므로 새 정보는 아니다 |
| L6 | 차단 규칙 종류 (2026-12-12, 결정 변경 확인 2026-12-13 — S10·L3 갱신) | `code: 'blocked'` 줄에 **어느 규칙에 걸렸는지**(예: 사설 IP·호스트명 규칙·포트·스킴·리다이렉트 대상)를 서버 로그에만 남긴다. 응답(L5)은 그대로라 요청자에게 새 정보는 없다. 그러려면 safe-fetch 실패 결과가 내부용 규칙 종류를 담아야 해 S10 "결과에도 넣지 않는다" 와 L3 "여기에도 없다" 를 바꾼다. **구현(2026-12-13)**: 필드 `rule` — `invalid-url`(해석 불가·빈 라벨) · `scheme` · `userinfo` · `port` · `host-name`(`localhost`·`.local`·`.internal`·`.arpa`) · `ip-literal`(URL 의 숫자 IP 가 S1) · `resolved-ip`(DNS 결과가 S1) 7개, 필드 `hop` — 0 은 입력 주소, 1~3 은 몇 번째 리다이렉트 대상에서 막혔는지. 차단된 IP·범위·리다이렉트 대상 호스트는 남기지 않는다(`host` 는 L1 대로 입력 주소의 호스트명). 두 필드는 `shared/lib/log-format` 허용 목록에 추가 |

### 이유

- 목적은 "어느 사이트가 자주 실패하는가"(셀렉터 보강·차단 대응 판단). 사용자 단위 추적은 목적이 아니다
- 호스트명 단독은 개인을 알아볼 수 없지만, 내부 ID 와 같은 줄에 있으면 DB 로 이메일과 이어져 이용 기록(개인정보)이 된다. 로그는 Vercel·Sentry(국외)에 쌓이고 탈퇴 시 지울 수 없다
- 쿼리에는 토큰·개인 식별 값이 실리는 링크가 있다 — 호스트명만
- (L6) 운영 중 정상 쇼핑몰이 막히면(비표준 포트 리다이렉트 등 — security-reviewer Info) 지금은 원인을 알 수 없다. 응답을 바꾸지 않으므로 내부망 탐지 힌트(S10 의 이유)는 그대로 막힌다. 로그에는 호스트명·규칙 종류만, 사용자 ID 없음(L2 그대로)
- `shared/lib/log-format` 허용 목록에 `host` 추가: 호스트명 모양(영숫자·`.`·`-`·`_`·IPv6 표기, 253자 이하)이 아니면 통째로 버리고 마스킹 규칙을 거친다

### 기각된 대안

- 남기지 않음(메인 최초 추천) — 사이트별 실패를 볼 수 없다
- 호스트명 + 사용자 ID — 처리방침 수집 항목·보유 기간·위탁 고지 부담, 민감한 관심사 추정 위험
- 차단된 주소는 호스트명 제외(메인 제안) — 사용자: 예외를 두지 않는다
- (L6) 규칙 종류를 기록하지 않음(L3 그대로) — 정상 사이트가 막혀도 원인을 알 수 없다

### 확장 지점

- 사용자별 추적이 필요해지면(남용 조사 등) 처리방침 갱신과 함께 다시 결정한다
- Vercel 요청 로그(IP·시각)와 대조하면 이론상 다시 이어질 수 있다 — 요청 로그에 사용자 ID 는 없다

### 결정일

2026-12-12 (사용자: 호스트명만·사용자 ID 없이, 차단 주소 예외 없음. L5 의 `not_allowed` 는 메인이 정하고 사용자가 확인 — 형식 오류와 다른 문구로 표시)

### 갱신 이력

- 2026-12-12 안건 5 최초 결정
- 2026-12-12 L5 사용자 확인 — 차단된 주소는 `not_allowed` 로 구분해 화면 문구를 다르게 표시한다
- 2026-12-12 L6 추가(사용자: 서버 로그에만 규칙 종류 기록) — **결정 변경 확인 필요**: S10·L3 를 바꾸는 결정이라 구현 전에 사용자 확인 후 S10·L3 본문을 갱신한다
- 2026-12-13 L6 결정 변경 확인(사용자) — S10 "결과에도 넣지 않는다" → 결과에는 로그용 규칙 종류, L3 "여기에도 없다" → L6 대로. 응답은 그대로
- 2026-12-13 L6 구현 — 필드 `rule`(7개 값)·`hop` 확정(결정이 "구현 때 정한다" 로 남긴 부분)
- 2027-01-01 P14 의 문자 목록을 `shared/lib/invisible-text` 로 옮김 — 저장하는 텍스트 입력도 같은 목록을 쓴다(`wishlist.md` W26). 목록과 미리보기 동작은 그대로
