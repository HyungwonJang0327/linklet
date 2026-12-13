import { readFile } from 'node:fs/promises'
import path from 'node:path'

import type { NextRequest } from 'next/server'

import { env } from '@/shared/config/env'

// 개발 전용 API 명세서 화면(Swagger UI) — decisions/api-spec.md D4.
// `pnpm dev` 에서만 열린다. 운영 빌드(`NODE_ENV=production` — next start·Vercel 프리뷰·운영)에서는 파일을 읽기 전에 404.
// 서빙하는 파일은 아래 이름뿐이다(경로 조각을 파일 경로에 그대로 쓰지 않는다). CDN 없이 swagger-ui-dist(dev 의존성)의 정적 파일을 쓴다.
//   /dev/api-docs              → Swagger UI HTML
//   /dev/api-docs/openapi.json → v2/openapi.json (pnpm openapi 로 갱신한 커밋본)
//   /dev/api-docs/swagger-ui.css · swagger-ui-bundle.js

export const dynamic = 'force-dynamic'

const BASE = '/dev/api-docs'

const SWAGGER_ASSETS = {
  'swagger-ui.css': 'text/css; charset=utf-8',
  'swagger-ui-bundle.js': 'text/javascript; charset=utf-8',
} as const

const PAGE = `<!doctype html>
<html lang="ko">
  <head>
    <meta charset="utf-8" />
    <title>Linklet v2 API (개발 전용)</title>
    <link rel="stylesheet" href="${BASE}/swagger-ui.css" />
  </head>
  <body>
    <div id="swagger-ui"></div>
    <script src="${BASE}/swagger-ui-bundle.js"></script>
    <script>
      window.ui = SwaggerUIBundle({ url: '${BASE}/openapi.json', dom_id: '#swagger-ui' })
    </script>
  </body>
</html>
`

const COMMON_HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }

function respond(body: string | Buffer, contentType: string): Response {
  return new Response(new Uint8Array(Buffer.from(body)), {
    status: 200,
    headers: { ...COMMON_HEADERS, 'Content-Type': contentType },
  })
}

function notFound(): Response {
  return new Response(null, { status: 404, headers: COMMON_HEADERS })
}

export async function GET(
  _request: NextRequest,
  ctx: RouteContext<'/dev/api-docs/[[...asset]]'>,
): Promise<Response> {
  if (env.NODE_ENV === 'production') return notFound()

  const { asset } = await ctx.params
  if (asset === undefined || asset.length === 0) return respond(PAGE, 'text/html; charset=utf-8')
  if (asset.length !== 1) return notFound()

  const [name] = asset
  if (name === 'openapi.json') {
    return respond(await readFile(path.join(process.cwd(), 'openapi.json')), 'application/json')
  }
  if (name !== undefined && Object.hasOwn(SWAGGER_ASSETS, name)) {
    const file = path.join(process.cwd(), 'node_modules', 'swagger-ui-dist', name)
    return respond(await readFile(file), SWAGGER_ASSETS[name as keyof typeof SWAGGER_ASSETS])
  }
  return notFound()
}
