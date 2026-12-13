import { describe, expect, it } from 'vitest'

import { loadBounded } from './bounded-load'

// v2/patches/parse5@7.3.0.patch — 속성 이름 중복 검사를 65번째 새 이름부터 Set 으로 한다(decisions/link-preview.md H5 보강).
// 시간은 time-budget.test.ts 가 보고, 여기서는 HTML 규칙(같은 이름은 처음 값만 남는다)이 그대로인지 본다.
// Set 으로 바뀌는 경계 64 앞뒤와, 태그마다 Set 이 새로 시작하는지.

const names = (count: number) => Array.from({ length: count }, (_, k) => `a${k}`)
const tag = (attrs: string[]) => `<div ${attrs.join(' ')}></div>`

describe('parse5 패치 — 중복 속성은 처음 값만 남는다', () => {
  it.each([1, 63, 64, 65, 200])('서로 다른 이름 %i 개 뒤의 중복', (count) => {
    const unique = names(count).map((name) => `${name}="first"`)
    // 맨 앞·맨 뒤 이름을 다시 쓰고, 새 이름 하나를 더한 뒤 또 중복
    const html = tag([...unique, 'a0="dup"', `a${count - 1}="dup"`, 'z="new"', 'z="dup"'])
    const div = loadBounded(html).$('div').get(0)
    expect(div?.attribs.a0).toBe('first')
    expect(div?.attribs[`a${count - 1}`]).toBe('first')
    expect(div?.attribs.z).toBe('new')
    expect(Object.keys(div?.attribs ?? {})).toHaveLength(count + 1)
  })

  it('앞 태그의 이름 목록이 다음 태그로 넘어가지 않는다 — 같은 이름 200개 태그 둘', () => {
    const attrs = names(200).map((name) => `${name}="v"`)
    const { $ } = loadBounded(`${tag(attrs)}${tag(attrs)}`)
    const counts = $('div')
      .map((_, div) => Object.keys($(div).attr() ?? {}).length)
      .get()
    expect(counts).toEqual([200, 200])
  })

  it('끝 태그의 속성(무시됨) 뒤 시작 태그도 이름을 모두 받는다', () => {
    const attrs = names(100).map((name) => `${name}="v"`)
    const { $ } = loadBounded(`<p></p ${attrs.join(' ')}><span ${attrs.join(' ')}></span>`)
    expect(Object.keys($('span').get(0)?.attribs ?? {})).toHaveLength(100)
  })
})
