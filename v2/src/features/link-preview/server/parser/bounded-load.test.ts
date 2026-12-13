import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { load } from 'cheerio'
import { describe, expect, it } from 'vitest'

import { loadBounded, MAX_FOSTER_SIBLINGS, MAX_TREE_DEPTH, MAX_TREE_NODES } from './bounded-load'
import type { Dom } from './dom'

// decisions/link-preview.md H5 — parse5 가 만드는 트리의 깊이·foster parenting 형제 수·노드 수에 상한을 두고, 닿으면 앞부분만 남긴다.

const FIXTURES_DIR = join(import.meta.dirname, '..', '__fixtures__')
const fixtureFiles = readdirSync(FIXTURES_DIR).filter((file) => file.endsWith('.html'))

type TreeNode = { parent: TreeNode | null }

/** 문서 루트 = 1 로 센 가장 깊은 노드(요소·텍스트 포함)의 깊이 */
function maxDepth($: Dom): number {
  let max = 0
  $('*')
    .contents()
    .add($('*'))
    .each((_, node) => {
      let depth = 0
      for (let current: TreeNode | null = node as TreeNode; current; current = current.parent) {
        depth++
      }
      max = Math.max(max, depth)
    })
  return max
}

/** `<body>` 안에 `<div>` 를 n 겹 (문서 1 · html 2 · body 3 이라 가장 안쪽 div 는 3 + n) */
const nestedDivs = (n: number, inner = '') =>
  `<!doctype html><html><head><title>T</title></head><body>${'<div>'.repeat(n)}${inner}${'</div>'.repeat(n)}</body></html>`

describe('loadBounded — 상한 안의 문서', () => {
  it.each(fixtureFiles)('%s — 기존 load 와 같은 트리, 자르지 않는다', (file) => {
    const html = readFileSync(join(FIXTURES_DIR, file), 'utf8')
    const { $, truncated } = loadBounded(html)
    expect(truncated).toBe(false)
    expect($.html()).toBe(load(html).html())
  })

  it(`가장 깊은 노드가 ${MAX_TREE_DEPTH} 이면 자르지 않는다`, () => {
    const html = nestedDivs(MAX_TREE_DEPTH - 3)
    const { $, truncated } = loadBounded(html)
    expect(truncated).toBe(false)
    expect(maxDepth($)).toBe(MAX_TREE_DEPTH)
    expect($.html()).toBe(load(html).html())
  })

  it('깨진 테이블의 foster parenting 도 상한 안이면 그대로다', () => {
    const html = `<table>${'<div>x</div>'.repeat(MAX_FOSTER_SIBLINGS - 10)}</table>`
    const { $, truncated } = loadBounded(html)
    expect(truncated).toBe(false)
    expect($.html()).toBe(load(html).html())
  })
})

describe('loadBounded — 깊이 상한', () => {
  it(`${MAX_TREE_DEPTH + 1} 번째 단계부터 버린다`, () => {
    const { $, truncated } = loadBounded(nestedDivs(MAX_TREE_DEPTH - 2))
    expect(truncated).toBe(true)
    expect(maxDepth($)).toBe(MAX_TREE_DEPTH)
  })

  it('텍스트는 세지 않는다 — 상한 깊이의 요소 안에도 들어간다', () => {
    const { $, truncated } = loadBounded(nestedDivs(MAX_TREE_DEPTH - 3, 'x'))
    expect(truncated).toBe(false)
    expect($('body').text()).toBe('x')
    expect(maxDepth($)).toBe(MAX_TREE_DEPTH + 1)
  })

  it('앞부분의 head 메타는 그대로 읽힌다', () => {
    const html =
      '<html><head><title>T</title><meta property="og:title" content="OG"></head><body>' +
      '<div>'.repeat(64_000)
    const { $, truncated } = loadBounded(html)
    expect(truncated).toBe(true)
    expect($('title').text()).toBe('T')
    expect($('meta[property="og:title"]').attr('content')).toBe('OG')
    expect(maxDepth($)).toBeLessThanOrEqual(MAX_TREE_DEPTH)
  })

  it('잘린 지점 뒤의 요소는 없다', () => {
    const html = `${nestedDivs(MAX_TREE_DEPTH)}<p class="after">뒤</p>`
    const { $, truncated } = loadBounded(html)
    expect(truncated).toBe(true)
    expect($('.after')).toHaveLength(0)
  })

  // 로컬 커버리지 실행 약 1초, CI(ubuntu-latest + 계측 + 파일 병렬)에서는 5초 기본 timeout 을 넘었다(2026-12-13 PR #32).
  // 시간이 아니라 상한 동작을 보는 테스트라 timeout 만 늘린다 — 시간 상한은 time-budget.test.ts(decisions/testing.md T14)
  it('서식 요소 재구성으로 깊어지는 트리도 잡는다 — 텍스트상 깊이는 2', () => {
    const reopened = Array.from({ length: 2_000 }, (_, k) => `<b id="b${k}"></p><p>`).join('')
    const { $, truncated } = loadBounded(`<p>${reopened}x`)
    expect(truncated).toBe(true)
    expect(maxDepth($)).toBeLessThanOrEqual(MAX_TREE_DEPTH)
  }, 20_000)
})

describe('loadBounded — foster parenting 형제 상한', () => {
  it(`형제 ${MAX_FOSTER_SIBLINGS} 개를 넘기 직전까지 넣고 버린다 — 깊이는 얕다`, () => {
    const { $, truncated } = loadBounded('<table><div>'.repeat(MAX_FOSTER_SIBLINGS * 2))
    expect(truncated).toBe(true)
    expect(maxDepth($)).toBeLessThan(10)
    expect($('body').children()).toHaveLength(MAX_FOSTER_SIBLINGS + 1)
  })

  it('형제가 많은 곳 뒤의 테이블에서 밀려나는 텍스트도 버린다', () => {
    const html = `${'<i></i>'.repeat(MAX_FOSTER_SIBLINGS)}<table>${'x<!---->'.repeat(10)}`
    const { $, truncated } = loadBounded(html)
    expect(truncated).toBe(true)
    expect($('body').text()).toBe('')
    expect($('i')).toHaveLength(MAX_FOSTER_SIBLINGS)
  })

  it('형제가 적으면 밀려나는 텍스트는 그대로다', () => {
    const html = `<i></i><table>${'x<!---->'.repeat(10)}</table>`
    const { $, truncated } = loadBounded(html)
    expect(truncated).toBe(false)
    expect($.html()).toBe(load(html).html())
  })
})

/** html·head·body 3개 뒤 `<body>` 안에 `<i>` 를 n 개 — 요소는 모두 3 + n 개 */
const flatItalics = (n: number) => `<html><head></head><body>${'<i></i>'.repeat(n)}</body></html>`

describe('loadBounded — 노드 수 상한', () => {
  it(`요소가 ${MAX_TREE_NODES} 개이면 자르지 않는다`, () => {
    const { $, truncated } = loadBounded(flatItalics(MAX_TREE_NODES - 3))
    expect(truncated).toBe(false)
    expect($('*')).toHaveLength(MAX_TREE_NODES)
  })

  it(`${MAX_TREE_NODES + 1} 번째 노드부터 버린다`, () => {
    const { $, truncated } = loadBounded(flatItalics(MAX_TREE_NODES - 2))
    expect(truncated).toBe(true)
    expect($('*')).toHaveLength(MAX_TREE_NODES)
  })

  it('서식 요소 재구성으로 불어나는 요소도 잡는다 — 앞부분의 head 메타는 그대로', () => {
    // `<dd><b>` 반복은 dd 마다 b 를 다시 열어 2MB 가 요소 150만 개가 된다(상한 전 힙 1.2GB)
    const html =
      '<html><head><title>T</title><meta property="og:title" content="OG"></head><body>' +
      '<dd><b>'.repeat(MAX_TREE_NODES)
    const { $, truncated } = loadBounded(html)
    expect(truncated).toBe(true)
    expect($('*')).toHaveLength(MAX_TREE_NODES)
    expect($('title').text()).toBe('T')
    expect($('meta[property="og:title"]').attr('content')).toBe('OG')
  })

  it('주석도 센다', () => {
    const { $, truncated } = loadBounded(`<body>${'<!---->'.repeat(MAX_TREE_NODES)}`)
    expect(truncated).toBe(true)
    expect($('body').contents()).toHaveLength(MAX_TREE_NODES - 3)
  })
})

describe('loadBounded — 호출 사이 상태 없음', () => {
  it('잘린 다음 호출도 처음부터 파싱한다', () => {
    expect(loadBounded(nestedDivs(MAX_TREE_DEPTH)).truncated).toBe(true)
    const { $, truncated } = loadBounded('<title>다음</title>')
    expect(truncated).toBe(false)
    expect($('title').text()).toBe('다음')
  })

  it('노드 수는 호출마다 처음부터 센다', () => {
    expect(loadBounded(flatItalics(MAX_TREE_NODES)).truncated).toBe(true)
    expect(loadBounded(flatItalics(MAX_TREE_NODES - 3)).truncated).toBe(false)
  })
})
