import { createHmac } from 'node:crypto'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { buildOpenApiDocument } from '@/openapi/document'
import type { db as Db } from '@/server/db'

import { canConnect } from '../../../../prisma/lib/tcp-probe.mts'

// 위시리스트·아이템 API 권한 행렬 — decisions/authorization.md P1~P5, AUDIT M1(IDOR). 엔드포인트 전부 × 요청자를 한 표로 본다.
// 요청자는 mock 하지 않는다: 세션 행 + 서명 쿠키 → getSession → toRequester(차단 확인 P4) → 서비스. 바꿔 끼우는 것은 next/headers 뿐이다.
// 명세(openapi)에 새 경로가 생겼는데 표에 없으면 실패한다. 테스트 DB 가 떠 있지 않으면 skip.

const { cookie } = vi.hoisted(() => ({ cookie: { current: null as string | null } }))

vi.mock('next/headers', () => ({
  headers: () =>
    Promise.resolve(new Headers(cookie.current === null ? {} : { cookie: cookie.current })),
}))
// 기능 index 는 화면 컴포넌트까지 불러온다 — 서버 부분만 실제 코드로
vi.mock('@/features/auth', async () => ({
  ...(await vi.importActual<object>('@/features/auth/server/authorization')),
  ...(await vi.importActual<object>('@/features/auth/server/requester')),
}))

type Context = { params: Promise<{ id: string }> }
type Handler = (request: NextRequest, context: Context) => Promise<Response>
type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
type Target = { readonly wishlistId: string; readonly itemIds: readonly string[] }

type Row = {
  readonly load: () => Promise<unknown>
  /** 경로의 {id} 에 넣을 값. 없으면 본인 목록처럼 대상이 없는 API */
  readonly id?: (target: Target) => string
  readonly body?: (target: Target) => unknown
  readonly owner: number
  /** 남의 것을 관리자가 부를 때 — 제재(삭제)만 된다(P3). 아니면 타인과 같다 */
  readonly adminAllowed?: true
}

const ITEM = { title: '접시', productUrl: 'https://shop.example.com/p/2' }
const ofWishlist = (target: Target) => target.wishlistId
const ofItem = (target: Target) => target.itemIds[0] ?? ''

const MATRIX: Record<string, Row> = {
  'GET /api/wishlists': { load: () => import('./route'), owner: 200 },
  'POST /api/wishlists': {
    load: () => import('./route'),
    body: () => ({ title: '새 목록', item: ITEM }),
    owner: 201,
  },
  'GET /api/wishlists/{id}': {
    load: () => import('./[id]/route'),
    id: ofWishlist,
    owner: 200,
  },
  'PATCH /api/wishlists/{id}': {
    load: () => import('./[id]/route'),
    id: ofWishlist,
    body: () => ({ title: '바뀐 제목' }),
    owner: 200,
  },
  'DELETE /api/wishlists/{id}': {
    load: () => import('./[id]/route'),
    id: ofWishlist,
    owner: 204,
    adminAllowed: true,
  },
  'POST /api/wishlists/{id}/items': {
    load: () => import('./[id]/items/route'),
    id: ofWishlist,
    body: () => ITEM,
    owner: 201,
  },
  'PUT /api/wishlists/{id}/items/order': {
    load: () => import('./[id]/items/order/route'),
    id: ofWishlist,
    body: ({ itemIds }) => ({ itemIds: [...itemIds].reverse() }),
    owner: 204,
  },
  'POST /api/wishlists/{id}/item-deletions': {
    load: () => import('./[id]/item-deletions/route'),
    id: ofWishlist,
    body: ({ itemIds }) => ({ itemIds }),
    owner: 204,
    adminAllowed: true,
  },
  'PATCH /api/items/{id}': {
    load: () => import('../items/[id]/route'),
    id: ofItem,
    body: () => ({ isReceived: true }),
    owner: 200,
  },
  'DELETE /api/items/{id}': {
    load: () => import('../items/[id]/route'),
    id: ofItem,
    owner: 204,
    adminAllowed: true,
  },
}

const WITH_TARGET = Object.keys(MATRIX).filter((name) => MATRIX[name]?.id !== undefined)
const MISSING_ID = '019b0000-0000-7000-8000-000000000000'
const CODE_OF: Record<number, string> = {
  401: 'UNAUTHENTICATED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
}

function testDbTarget(): { host: string; port: number } {
  const url = new URL(process.env.DATABASE_URL ?? '')
  return { host: url.hostname, port: Number(url.port) }
}

const reachable = await canConnect(testDbTarget())

it('명세의 위시리스트·아이템 API 가 전부 표에 있다', () => {
  const METHODS = ['get', 'post', 'put', 'patch', 'delete']
  const documented = Object.entries(buildOpenApiDocument().paths ?? {})
    .filter(([path]) => /^\/api\/(?:wishlists|items)(?:\/|$)/.test(path))
    .flatMap(([path, item]) =>
      Object.keys(item ?? {})
        .filter((method) => METHODS.includes(method))
        .map((method) => `${method.toUpperCase()} ${path}`),
    )
  expect(Object.keys(MATRIX).sort()).toEqual(documented.sort())
})

describe.skipIf(!reachable)('권한 행렬 — 통합 (로컬 테스트 DB, 미기동이면 skip)', () => {
  let db: typeof Db
  let resetTestDatabase: (client: typeof Db) => Promise<void>
  let secret: string
  const cookies: Record<'owner' | 'other' | 'admin' | 'bannedOwner', string> = {
    owner: '',
    other: '',
    admin: '',
    bannedOwner: '',
  }
  let ownerId: string
  let bannedId: string

  /** better-call 서명 쿠키 — session.integration.test.ts 와 같은 계산 */
  const cookieOf = (token: string) => {
    const signature = createHmac('sha256', secret).update(token).digest('base64')
    return `better-auth.session_token=${encodeURIComponent(`${token}.${signature}`)}`
  }

  const signUp = async (name: string, role: 'user' | 'admin' = 'user') => {
    const { auth } = await import('@/server/auth')
    const user = await db.user.create({
      data: { name: `이름-${name}`, email: `${name}@example.test`, role },
    })
    const session = await (await auth.$context).internalAdapter.createSession(user.id)
    return { id: user.id, cookie: cookieOf(session.token) }
  }

  const makeTarget = async (userId: string, isPublic: boolean): Promise<Target> => {
    const { id, items } = await db.wishlist.create({
      data: {
        userId,
        title: '생일',
        isPublic,
        items: { create: [0, 1].map((position) => ({ ...ITEM, title: '컵', position })) },
      },
      include: { items: { orderBy: { position: 'asc' } } },
    })
    return { wishlistId: id, itemIds: items.map((item) => item.id) }
  }

  const rowOf = (name: string): Row => {
    const row = MATRIX[name]
    if (row === undefined) throw new Error(`no row: ${name}`)
    return row
  }

  const call = async (name: string, as: string | null, target: Target, id?: string) => {
    const row = rowOf(name)
    const [method = '', path = ''] = name.split(' ')
    const targetId = id ?? row.id?.(target) ?? ''
    const handler = ((await row.load()) as Record<Method, Handler>)[method as Method]
    const body = row.body?.(target)
    cookie.current = as
    return handler(
      new NextRequest(`http://linklet.test${path.replace('{id}', targetId)}`, {
        method,
        ...(body !== undefined && {
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
      }),
      { params: Promise.resolve({ id: targetId }) },
    )
  }

  const snapshot = () =>
    db.wishlist.findMany({
      orderBy: { id: 'asc' },
      include: { items: { orderBy: { id: 'asc' } } },
    })

  /** 거부되면 코드가 상태와 맞고 데이터가 그대로다 */
  const expectRejected = async (
    name: string,
    as: string | null,
    target: Target,
    status: number,
  ) => {
    const before = await snapshot()
    const response = await call(name, as, target)
    expect(response.status).toBe(status)
    expect((await response.json()).error.code).toBe(CODE_OF[status])
    expect(await snapshot()).toEqual(before)
  }

  beforeAll(async () => {
    ;({ db } = await import('@/server/db'))
    ;({ resetTestDatabase } = await import('@/server/test-db'))
    secret = (await import('@/shared/config/env')).env.BETTER_AUTH_SECRET
  })

  beforeEach(async () => {
    await resetTestDatabase(db)
    const [owner, other, admin, banned] = [
      await signUp('owner'),
      await signUp('other'),
      await signUp('admin', 'admin'),
      await signUp('banned'),
    ]
    ownerId = owner.id
    bannedId = banned.id
    // 세션을 만든 뒤에 차단한다 — 살아 있는 세션을 거르는지(P4)
    await db.user.update({ where: { id: banned.id }, data: { banned: true } })
    Object.assign(cookies, {
      owner: owner.cookie,
      other: other.cookie,
      admin: admin.cookie,
      bannedOwner: banned.cookie,
    })
  })

  afterAll(async () => {
    await db.$disconnect()
  })

  describe.each(Object.keys(MATRIX))('%s', (name) => {
    it('비로그인 — 401', async () => {
      await expectRejected(name, null, await makeTarget(ownerId, true), 401)
    })

    it('차단된 사용자는 자기 것이어도 — 401 (P4)', async () => {
      await expectRejected(name, cookies.bannedOwner, await makeTarget(bannedId, true), 401)
    })

    it.each([true, false])('소유자 (공개 %s) — 성공', async (isPublic) => {
      const response = await call(name, cookies.owner, await makeTarget(ownerId, isPublic))
      expect(response.status).toBe(rowOf(name).owner)
    })
  })

  describe.each(WITH_TARGET)('%s — 남의 것', (name) => {
    it('타인 — 공개 403 · 비공개 404', async () => {
      await expectRejected(name, cookies.other, await makeTarget(ownerId, true), 403)
      await expectRejected(name, cookies.other, await makeTarget(ownerId, false), 404)
    })

    it('관리자 — 삭제만 성공, 그 외는 타인과 같다 (P3)', async () => {
      const row = rowOf(name)
      for (const [isPublic, denied] of [
        [true, 403],
        [false, 404],
      ] as const) {
        const target = await makeTarget(ownerId, isPublic)
        if (row.adminAllowed) {
          expect((await call(name, cookies.admin, target)).status).toBe(row.owner)
        } else {
          await expectRejected(name, cookies.admin, target, denied)
        }
      }
    })

    it('없는 id 는 비로그인 401 · 로그인 404 — 남의 비공개와 본문이 같다 (P5)', async () => {
      const target = await makeTarget(ownerId, false)
      expect((await call(name, null, target, MISSING_ID)).status).toBe(401)
      const missing = await call(name, cookies.other, target, MISSING_ID)
      expect(missing.status).toBe(404)
      const hidden = await call(name, cookies.other, target)
      expect(await hidden.json()).toStrictEqual(await missing.json())
    })
  })

  // 함정 3(AUDIT H3) — 소유자·타인·관리자 누구에게 가는 본문이든 사용자 정보가 없다
  it.each(Object.keys(MATRIX))('%s — 성공·실패 응답에 개인정보가 없다', async (name) => {
    const PRIVATE_KEYS = ['user', 'userId', 'owner', 'email', 'name', 'image', 'role', 'session']
    const keysOf = (value: unknown): string[] =>
      typeof value === 'object' && value !== null
        ? Object.entries(value).flatMap(([key, child]) => [key, ...keysOf(child)])
        : []
    for (const as of [cookies.other, cookies.admin, cookies.owner]) {
      const text = await (await call(name, as, await makeTarget(ownerId, true))).text()
      const keys = text === '' ? [] : keysOf(JSON.parse(text))
      expect(keys.filter((key) => PRIVATE_KEYS.includes(key))).toEqual([])
      for (const value of [ownerId, '이름-', '@example.test']) expect(text).not.toContain(value)
    }
  })

  it('목록은 본인 것만 — 관리자도 남의 것이 섞이지 않는다', async () => {
    const target = await makeTarget(ownerId, true)
    for (const [as, count] of [
      [cookies.owner, 1],
      [cookies.other, 0],
      [cookies.admin, 0],
    ] as const) {
      const { data } = await (await call('GET /api/wishlists', as, target)).json()
      expect(data).toHaveLength(count)
    }
  })
})
