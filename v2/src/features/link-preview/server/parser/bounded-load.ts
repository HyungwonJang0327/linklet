import 'server-only'

import { load } from 'cheerio'
import { adapter } from 'parse5-htmlparser2-tree-adapter'

import type { Dom } from './dom'

// 상한을 둔 HTML 파싱 — decisions/link-preview.md H5 (security-reviewer 2026-12-12 H-1 (c)·메모리 증폭).
// parse5 트리 구성은 열린 요소 깊이에 대해 제곱이라, 2MB 안에 깊게 중첩된 HTML 이면 파싱이 분 단위로 길어진다.
// 파싱 전에 텍스트로 깊이를 추정하면 parse5 와 어긋나는 곳(서식 요소 재구성 등)이 우회로가 되므로,
// cheerio 가 원래 쓰는 트리 어댑터를 감싸 parse5 가 **실제로 만드는 트리**에서 재고, 상한에 닿으면 그 자리에서 멈춘다.
// 멈춘 시점까지 만든 트리는 온전한 문서라 앞부분(`<head>` 메타 등)은 그대로 질의한다.

/**
 * 요소를 넣을 부모의 깊이 상한 (문서 루트 = 1). 실제 페이지는 수십 단계.
 * 텍스트는 `insertText` 로 들어가 세지 않는다 — 더 깊어지지 않으므로 상한 깊이의 요소 안에도 들어간다
 */
export const MAX_TREE_DEPTH = 256
/**
 * 기존 형제 앞에 끼워 넣을(foster parenting) 부모의 자식 수 상한 — 넘기 직전까지 넣는다.
 * 어댑터의 `insertBefore`·`insertTextBefore` 가 형제 목록을 `indexOf` 로 찾아,
 * `<table><div>` 반복이나 형제가 많은 곳 뒤의 테이블에서 밀려나는 텍스트가 깊이와 무관하게 제곱이 된다
 */
export const MAX_FOSTER_SIBLINGS = 1000
/**
 * 트리에 넣는 노드(요소·주석) 수 상한 — 넘기 직전까지 넣는다. 텍스트는 이웃 텍스트와 합쳐져 요소·주석 수를 넘지 못한다.
 * 서식 요소 재구성(`<dd><b>` 반복 등)은 깊이·형제 상한 안에서도 입력 2MB 를 요소 150만 개·힙 1.2GB 로 키운다.
 * 실제 상품 페이지는 수천 개, 10만 개면 힙 약 90MB (security-reviewer 2026-12-12 메모리 증폭)
 */
export const MAX_TREE_NODES = 100_000

type TreeAdapter = typeof adapter
type ParentNode = Parameters<TreeAdapter['appendChild']>[0]
type DocumentNode = ReturnType<TreeAdapter['createDocument']>

/**
 * cheerio 1.x 의 `load(content: string | AnyNode, options?: CheerioOptions)` 중 여기서 쓰는 모양.
 * 직접 부르지 않는 이유는 `dom.ts` 와 같다 — 리뉴얼 기간에는 루트의 `@types/cheerio`(0.22)가 로컬 타입 검사에 섞여
 * `treeAdapter` 옵션과 Document 인자를 거부한다(CI 는 통과). 교체(Phase 8) 뒤에는 `load` 를 그대로 불러도 된다
 */
type LoadWithTreeAdapter = (
  content: string | DocumentNode,
  options?: { treeAdapter: TreeAdapter },
) => Dom
const loadDom = load as unknown as LoadWithTreeAdapter

/** 상한에 닿아 파싱을 멈출 때 parse5 밖으로 빠져나오는 용도. 이 모듈 밖으로 나가지 않는다 */
class ParseLimitReached extends Error {}

function depthOf(node: ParentNode): number {
  let depth = 0
  for (let current: ParentNode | null = node; current; current = current.parent) depth++
  return depth
}

function guardDepth(parent: ParentNode): void {
  if (depthOf(parent) >= MAX_TREE_DEPTH) throw new ParseLimitReached()
}

function guardFosterSiblings(parent: ParentNode): void {
  if (parent.children.length >= MAX_FOSTER_SIBLINGS) throw new ParseLimitReached()
}

export type BoundedDom = {
  $: Dom
  /** 상한에 닿아 뒷부분을 버렸으면 true */
  truncated: boolean
}

export function loadBounded(html: string): BoundedDom {
  let document: DocumentNode | undefined
  let nodes = 0
  const guardNodeCount = () => {
    if (nodes >= MAX_TREE_NODES) throw new ParseLimitReached()
    nodes++
  }
  const treeAdapter: TreeAdapter = {
    ...adapter,
    createDocument() {
      document = adapter.createDocument()
      return document
    },
    appendChild(parent, child) {
      guardDepth(parent)
      guardNodeCount()
      adapter.appendChild(parent, child)
    },
    insertBefore(parent, child, reference) {
      guardDepth(parent)
      guardFosterSiblings(parent)
      guardNodeCount()
      adapter.insertBefore(parent, child, reference)
    },
    insertTextBefore(parent, text, reference) {
      guardFosterSiblings(parent)
      adapter.insertTextBefore(parent, text, reference)
    },
  }

  try {
    return { $: loadDom(html, { treeAdapter }), truncated: false }
  } catch (error) {
    if (!(error instanceof ParseLimitReached) || !document) throw error
    return { $: loadDom(document), truncated: true }
  }
}
