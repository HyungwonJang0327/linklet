import { globSync, readFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { buildOpenApiDocument } from './document'

// decisions/api-spec.md D5 — app/api/**/route.ts 가 내보내는 경로·메서드와 명세서의 paths 가 정확히 같아야 한다.
// 새 API 를 만들고 명세서 항목을 빠뜨리면(또는 지운 API 가 명세서에 남으면) 여기서 실패한다.
// `/api/auth/*` 는 Better Auth 형식이라 명세서 범위 밖이다(api-response 예외).

const V2_ROOT = path.resolve(import.meta.dirname, '../..')
const API_DIR = 'src/app/api'
const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const
const EXPORTED_METHOD = new RegExp(
  String.raw`export\s+(?:const|(?:async\s+)?function)\s+(${HTTP_METHODS.join('|')})\b`,
  'g',
)

/** `src/app/api/wishlists/[id]/route.ts` → `/api/wishlists/{id}` */
function toApiPath(file: string): string {
  const segments = path.dirname(path.relative(path.join(V2_ROOT, 'src/app'), file)).split(path.sep)
  return `/${segments
    .map((segment) => {
      if (segment.startsWith('[...') || segment.startsWith('[[')) {
        throw new Error(`catch-all 경로는 명세서 규칙이 없다: ${file}`)
      }
      return segment.startsWith('[') ? `{${segment.slice(1, -1)}}` : segment
    })
    .join('/')}`
}

function routeOperations(): string[] {
  const files = globSync(`${API_DIR}/**/route.ts`, { cwd: V2_ROOT })
    .map((file) => path.join(V2_ROOT, file))
    .filter((file) => !file.includes(`${path.sep}api${path.sep}auth${path.sep}`))
  return files.flatMap((file) => {
    const methods = [...readFileSync(file, 'utf8').matchAll(EXPORTED_METHOD)].map((m) => m[1])
    if (methods.length === 0) throw new Error(`HTTP 메서드 export 를 찾지 못함: ${file}`)
    return methods.map((method) => `${method} ${toApiPath(file)}`)
  })
}

function documentOperations(): string[] {
  const paths = buildOpenApiDocument().paths ?? {}
  return Object.entries(paths).flatMap(([apiPath, item]) =>
    Object.keys(item ?? {})
      .filter((key) => (HTTP_METHODS as readonly string[]).includes(key.toUpperCase()))
      .map((method) => `${method.toUpperCase()} ${apiPath}`),
  )
}

describe('명세서 ↔ route.ts', () => {
  it('경로·메서드가 정확히 같다', () => {
    expect(documentOperations().sort()).toEqual(routeOperations().sort())
  })

  it('찾은 route 가 비어 있지 않다 — 검색 경로가 틀려 빈 목록끼리 같아지는 것을 막는다', () => {
    expect(routeOperations()).toEqual(
      expect.arrayContaining(['GET /api/health', 'POST /api/link-previews']),
    )
  })

  it('동적 세그먼트 표기', () => {
    expect(toApiPath(path.join(V2_ROOT, 'src/app/api/wishlists/[id]/items/route.ts'))).toBe(
      '/api/wishlists/{id}/items',
    )
  })
})
