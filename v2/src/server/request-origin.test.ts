import { describe, expect, it } from 'vitest'

import { isAllowedWriteOrigin } from './request-origin'

// decisions/error-handling.md E7 — 쓰기 요청 출처 판정

function headers(init: Record<string, string>): Headers {
  return new Headers(init)
}

const SAME = { host: 'linklet.app' }

describe('isAllowedWriteOrigin', () => {
  describe('검사하지 않는 메서드는 항상 통과', () => {
    it.each(['GET', 'HEAD', 'OPTIONS'])('%s + cross-site', (method) => {
      expect(
        isAllowedWriteOrigin(
          method,
          headers({ ...SAME, 'sec-fetch-site': 'cross-site', origin: 'https://evil.example' }),
        ),
      ).toBe(true)
    })
  })

  describe.each(['POST', 'PUT', 'PATCH', 'DELETE', 'post'])('%s', (method) => {
    it('같은 출처(Origin host = host) → 통과', () => {
      expect(
        isAllowedWriteOrigin(
          method,
          headers({ ...SAME, 'sec-fetch-site': 'same-origin', origin: 'https://linklet.app' }),
        ),
      ).toBe(true)
    })

    it('두 헤더 모두 없음(비브라우저) → 통과', () => {
      expect(isAllowedWriteOrigin(method, headers(SAME))).toBe(true)
    })

    it.each(['cross-site', 'same-site', ' Cross-Site '])('Sec-Fetch-Site %j → 거부', (site) => {
      expect(isAllowedWriteOrigin(method, headers({ ...SAME, 'sec-fetch-site': site }))).toBe(false)
    })

    it('Sec-Fetch-Site same-origin 이어도 Origin host 가 다르면 거부', () => {
      expect(
        isAllowedWriteOrigin(
          method,
          headers({ ...SAME, 'sec-fetch-site': 'same-origin', origin: 'https://evil.example' }),
        ),
      ).toBe(false)
    })

    it('Sec-Fetch-Site none + 같은 출처 → 통과', () => {
      expect(
        isAllowedWriteOrigin(
          method,
          headers({ ...SAME, 'sec-fetch-site': 'none', origin: 'https://linklet.app' }),
        ),
      ).toBe(true)
    })

    it.each([
      ['다른 사이트', 'https://evil.example'],
      ['하위 도메인', 'https://a.linklet.app'],
      ['포트 다름', 'https://linklet.app:8443'],
      ['접미사 위장', 'https://linklet.app.evil.example'],
      ['"null"(샌드박스 iframe·opaque)', 'null'],
      ['URL 아님', 'not a url'],
      ['http(s) 아님', 'chrome-extension://abc'],
    ])('Origin %s → 거부', (_, origin) => {
      expect(isAllowedWriteOrigin(method, headers({ ...SAME, origin }))).toBe(false)
    })

    it('Origin 대소문자·기본 포트는 정규화해 비교', () => {
      expect(
        isAllowedWriteOrigin(method, headers({ ...SAME, origin: 'https://LinkLet.App:443' })),
      ).toBe(true)
      expect(
        isAllowedWriteOrigin(
          method,
          headers({ host: 'LINKLET.APP', origin: 'https://linklet.app' }),
        ),
      ).toBe(true)
    })

    it('http 와 https 는 host 만 본다(Next Server Actions 와 같음)', () => {
      expect(isAllowedWriteOrigin(method, headers({ ...SAME, origin: 'http://linklet.app' }))).toBe(
        true,
      )
    })

    it('로컬 포트 포함 host', () => {
      expect(
        isAllowedWriteOrigin(
          method,
          headers({ host: 'localhost:3002', origin: 'http://localhost:3002' }),
        ),
      ).toBe(true)
      expect(
        isAllowedWriteOrigin(
          method,
          headers({ host: 'localhost:3002', origin: 'http://localhost:3000' }),
        ),
      ).toBe(false)
    })

    describe('x-forwarded-host 가 있으면 그 첫 값과 비교 (Vercel 등 프록시)', () => {
      it('첫 값과 같으면 통과', () => {
        expect(
          isAllowedWriteOrigin(
            method,
            headers({
              host: 'internal:3000',
              'x-forwarded-host': 'linklet.app, proxy.internal',
              origin: 'https://linklet.app',
            }),
          ),
        ).toBe(true)
      })

      it('host 와 같아도 x-forwarded-host 와 다르면 거부', () => {
        expect(
          isAllowedWriteOrigin(
            method,
            headers({
              host: 'linklet.app',
              'x-forwarded-host': 'other.app',
              origin: 'https://linklet.app',
            }),
          ),
        ).toBe(false)
      })

      it('빈 x-forwarded-host 는 무시하고 host 로', () => {
        expect(
          isAllowedWriteOrigin(
            method,
            headers({
              host: 'linklet.app',
              'x-forwarded-host': ' ',
              origin: 'https://linklet.app',
            }),
          ),
        ).toBe(true)
      })
    })

    it('요청 host 를 알 수 없으면 Origin 이 있을 때 거부', () => {
      expect(isAllowedWriteOrigin(method, headers({ origin: 'https://linklet.app' }))).toBe(false)
    })
  })
})
