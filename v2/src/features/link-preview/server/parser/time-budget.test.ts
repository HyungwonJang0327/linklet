import { describe, expect, it } from 'vitest'

import { parseLinkPreview } from './index'
import { normalizeAmount, parsePriceText, parseStructuredPrice } from './price-format'
import { pickLargestFromSrcset } from './srcset'

// 파서는 외부 HTML(최대 2MB)을 동기로 처리한다 — 입력 크기에 선형으로 끝나야 한다(security-reviewer 2026-12-12 H-1).
// 고치기 전 수치: 가격 쉼표 20만 자 약 20초, srcset 쉼표 20만 자 약 15초. 예산은 CI 여유를 두고 넉넉히 잡는다.
// 3초: 커버리지 계측(test:coverage, CI quality 잡)에서 '형제 요소 2만 개' 가 1.0~1.1초라 1초 예산은 불안정했다.
// 고치기 전 수치(12~20초)와는 여전히 크게 떨어져 회귀는 잡힌다 (사용자 결정 2026-12-12)
// 이 파일은 Vitest project `budget` 으로 커버리지 계측 없이 따로 돈다(pnpm test:budget, decisions/testing.md T14 2026-12-13)

const BUDGET_MS = 3_000
const URL = 'https://shop.example.com/p/1'
const LONG = 200_000

function elapsed(run: () => unknown): number {
  const started = performance.now()
  run()
  return performance.now() - started
}

const page = (inner: string) => `<!doctype html><html><head></head><body>${inner}</body></html>`

/** ` a0 a1 a2 …` — 길이가 size 에 닿을 때까지 서로 다른 속성 이름 */
function manyAttrNames(size: number): string {
  const parts: string[] = []
  for (let k = 0, length = 0; length < size; k++) {
    const part = ` a${k}`
    parts.push(part)
    length += part.length
  }
  return parts.join('')
}

describe('파서 시간 예산 — 정규식 역추적', () => {
  it.each<[string, () => unknown]>([
    ['normalizeAmount — 쉼표 열 뒤 숫자', () => normalizeAmount(`1${','.repeat(LONG)}1`)],
    ['normalizeAmount — 점 열 뒤 글자', () => normalizeAmount(`1${'.'.repeat(LONG)}x`)],
    ['parsePriceText — 쉼표 열', () => parsePriceText(`₩1${','.repeat(LONG)}1원`)],
    ['parsePriceText — 숫자·쉼표 반복', () => parsePriceText('1,'.repeat(LONG / 2))],
    ['parsePriceText — 공백 열', () => parsePriceText(`${' '.repeat(LONG)}1`)],
    [
      'parseStructuredPrice — 문자열 금액',
      () => parseStructuredPrice(`9${'.,'.repeat(LONG / 2)}9`, 'KRW'),
    ],
    ['srcset — URL 안 쉼표 열', () => pickLargestFromSrcset(`x${','.repeat(LONG)}y, z 2x`)],
    ['srcset — 쉼표만', () => pickLargestFromSrcset(','.repeat(LONG))],
    ['srcset — 공백 열', () => pickLargestFromSrcset(`a.jpg${' '.repeat(LONG)}300w`)],
    ['srcset — 후보 10만 개', () => pickLargestFromSrcset('a.jpg 1x, '.repeat(LONG / 2))],
  ])(`%s — ${BUDGET_MS}ms 안에 끝난다`, (_name, run) => {
    expect(elapsed(run)).toBeLessThan(BUDGET_MS)
  })
})

describe('파서 시간 예산 — HTML 경로', () => {
  it.each<[string, string]>([
    ['.price 텍스트의 쉼표 열', page(`<div class="price">1${','.repeat(LONG)}1</div>`)],
    [
      '메타 가격의 쉼표 열',
      `<meta property="product:price:amount" content="1${','.repeat(LONG)}1">`,
    ],
    [
      'JSON-LD 가격의 쉼표 열',
      `<script type="application/ld+json">${JSON.stringify({
        '@type': 'Product',
        offers: { '@type': 'Offer', price: `1${','.repeat(LONG)}1` },
      })}</script>`,
    ],
    [
      '상품 이미지 srcset 의 쉼표 열',
      page(`<img class="product-main" srcset="x${','.repeat(LONG)}y, z 2x">`),
    ],
    ['긴 제목', `<title>${'가'.repeat(LONG)}</title>`],
    ['형제 요소 2만 개', page('<div class="item"><span>1</span></div>'.repeat(20_000))],
    // 트리 구성 상한(decisions/link-preview.md H5). 고치기 전: 깊이 6.4만 약 12초, 나머지 둘은 2MB 에서 2.5~4.3초
    ['깊이 6.4만 겹', page('<div>'.repeat(64_000))],
    [
      '서식 요소 재구성 2만 번',
      page(Array.from({ length: 20_000 }, (_, k) => `<b id="b${k}"></p><p>`).join('')),
    ],
    ['깨진 테이블 foster parenting 10만 번', page('<table><div>'.repeat(100_000))],
    // 노드 수 상한(H5). 고치기 전: 요소 150만 개·힙 1.25GB
    ['서식 요소 재구성으로 불어나는 요소 2MB', page('<dd><b>'.repeat(300_000))],
    [
      '형제 많은 곳 뒤 테이블의 밀려나는 텍스트',
      page(`${'<i></i>'.repeat(50_000)}<table>${'x<!---->'.repeat(50_000)}`),
    ],
    // 토크나이저의 속성 이름 중복 검사(트리 전 단계라 H5 상한 밖) — v2/patches/parse5@7.3.0.patch.
    // 고치기 전: 한 태그 200KB 1.3초, 2MB 약 100초(security-reviewer 2026-12-13 H-A)
    ['한 태그에 서로 다른 속성 이름 2MB', page(`<div${manyAttrNames(2_000_000)}>`)],
    [
      '태그 10개에 각각 서로 다른 속성 이름 200KB',
      page(`<div${manyAttrNames(200_000)}></div>`.repeat(10)),
    ],
  ])(`%s — ${BUDGET_MS}ms 안에 끝난다`, (_name, html) => {
    expect(elapsed(() => parseLinkPreview(html, URL))).toBeLessThan(BUDGET_MS)
  })
})

describe('길이 상한을 넘는 가격 표기는 가격이 아니다', () => {
  it('40자까지는 읽고, 넘으면 null', () => {
    expect(normalizeAmount('999,999,999,999.00')).toBe('999999999999.00')
    expect(normalizeAmount(`1${','.repeat(40)}`)).toBeNull()
    expect(parsePriceText(`1${','.repeat(LONG)}1`)).toEqual({ price: null, currency: null })
  })

  it('끝에 붙은 구분자 정리는 그대로다', () => {
    expect(normalizeAmount('45,000.')).toBe('45000')
    expect(normalizeAmount('45,000,,..')).toBe('45000')
    expect(pickLargestFromSrcset('a.jpg,,, b.jpg 2x')).toBe('b.jpg')
    expect(pickLargestFromSrcset('a.jpg,')).toBe('a.jpg')
  })
})
