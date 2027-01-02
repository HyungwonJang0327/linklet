import { expect, test } from '@playwright/test'

import { signInAs } from './helpers/session'

// POST /api/uploads — 운영 빌드에서 로그인·본문 읽기·형식 검사까지(F20). E2E 서버에는 저장소 설정이 없어 성공 경로는 통합 테스트가 맡는다.

const upload = (data: Buffer) => ({ data, headers: { 'Content-Type': 'image/png' } })

test.describe('POST /api/uploads', () => {
  test('비로그인 — 401 UNAUTHENTICATED', async ({ request }) => {
    const response = await request.post('/api/uploads', upload(Buffer.from('x')))
    expect(response.status()).toBe(401)
    expect((await response.json()).error.code).toBe('UNAUTHENTICATED')
  })

  test('로그인 + PNG 가 아닌 내용 — 400 invalid_image, 4MB 초과 — 400 too_big', async ({
    context,
  }) => {
    await signInAs(context, 'user')
    const codeOf = async (data: Buffer) => {
      const response = await context.request.post('/api/uploads', upload(data))
      expect(response.status()).toBe(400)
      return (await response.json()).error.details
    }

    expect(await codeOf(Buffer.from('<svg/>'))).toEqual([{ path: '', code: 'invalid_image' }])
    expect(await codeOf(Buffer.alloc(4 * 1024 * 1024 + 1))).toEqual([{ path: '', code: 'too_big' }])
  })
})
