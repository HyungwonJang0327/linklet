import 'server-only'

import type { load } from 'cheerio'

// cheerio 타입 별칭과 요소 값 읽기 — 파서 모듈들이 같이 쓴다.
// `CheerioAPI` 를 직접 import 하지 않는 이유: 리뉴얼 기간에는 루트(기존 앱)의 `node_modules/@types/cheerio`(0.22 용)가
// 상위 폴더 탐색으로 v2 타입 검사에 섞여 로컬에서만 `has no exported member 'CheerioAPI'` 가 난다(CI 에는 루트 node_modules 가 없다).
// `load` 의 반환 타입에서 얻으면 두 환경 모두 통과한다. 교체(Phase 8) 뒤에는 `CheerioAPI` 로 바꿔도 된다.

/** `load(html)` 이 돌려주는 `$` */
export type Dom = ReturnType<typeof load>
/** `$(selector)` 가 돌려주는 선택 결과 */
export type Selection = ReturnType<Dom>

/**
 * microdata(`itemprop`) 요소의 값 — `content` 속성이 있으면 그것, 없으면 텍스트(decisions/link-preview.md P5).
 * `<meta itemprop="price" content="12000">` 처럼 값이 속성에만 있는 요소는 텍스트가 비어 있다.
 */
export function itempropValue(element: Selection): string {
  return element.attr('content') || element.text()
}
