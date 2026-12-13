import { expect, test } from '@playwright/test'

// 개발 전용 API 명세서 화면(/dev/api-docs) — 운영 빌드에서는 열리지 않아야 한다(decisions/api-spec.md D4, 사용자 2026-12-13).
// E2E 서버는 운영 빌드(next start, NODE_ENV=production)라 Vercel 프리뷰·운영과 같은 조건이다.
// 개발 서버에서 열리는지는 단위 테스트(src/app/dev/api-docs/[[...asset]]/route.test.ts)가 본다.

for (const pathname of [
  '/dev/api-docs',
  '/dev/api-docs/openapi.json',
  '/dev/api-docs/swagger-ui-bundle.js',
  '/dev/api-docs/swagger-ui.css',
]) {
  test(`운영 빌드 ${pathname} → 404, 명세서·Swagger 파일이 나가지 않는다`, async ({ request }) => {
    const response = await request.get(pathname)
    expect(response.status()).toBe(404)
    const body = await response.text()
    expect(body).not.toContain('"openapi"')
    expect(body).not.toContain('SwaggerUIBundle')
  })
}
