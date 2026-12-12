import 'server-only'

// `srcset` 에서 가장 큰 이미지 후보를 고른다(decisions/link-preview.md P11).
// 기존 파서는 쉼표로만 자르고 `300w` 와 `2x` 를 같은 숫자로 비교했다(결함 12).

type Candidate = { url: string; width: number | null; density: number | null }

/**
 * 끝에 붙은 쉼표를 뺀 길이. 정규식 `/,+$/` 은 쉼표가 길게 이어지다 다른 글자로 끝나는 URL 에서 O(n²) 가 된다
 * (security-reviewer 2026-12-12 H-1) — 뒤에서부터 센다.
 */
function endWithoutCommas(text: string): number {
  let end = text.length
  while (end > 0 && text.charAt(end - 1) === ',') end -= 1
  return end
}

/**
 * HTML 표준의 srcset 분해 순서를 따른다: 공백·쉼표를 건너뛰고 → 공백 전까지가 URL → 다음 쉼표 전까지가 디스크립터.
 * URL 안의 쉼표(`…/w_300,h_200/a.jpg`)는 뒤에 공백이 올 때까지 URL 의 일부다.
 */
function parseSrcset(srcset: string): Candidate[] {
  const candidates: Candidate[] = []
  let position = 0

  while (position < srcset.length) {
    while (position < srcset.length && /[\s,]/.test(srcset.charAt(position))) position += 1
    if (position >= srcset.length) break

    const urlStart = position
    while (position < srcset.length && !/\s/.test(srcset.charAt(position))) position += 1
    let url = srcset.slice(urlStart, position)

    let descriptor = ''
    if (url.endsWith(',')) {
      // 디스크립터 없이 바로 다음 후보로 넘어간 경우
      url = url.slice(0, endWithoutCommas(url))
    } else {
      const descriptorStart = position
      while (position < srcset.length && srcset.charAt(position) !== ',') position += 1
      descriptor = srcset.slice(descriptorStart, position).trim()
    }

    const candidate = toCandidate(url, descriptor)
    if (candidate !== null) candidates.push(candidate)
  }
  return candidates
}

/** 디스크립터를 읽을 수 없는 후보는 버린다. 디스크립터가 없으면 `1x` */
function toCandidate(url: string, descriptor: string): Candidate | null {
  if (url === '') return null
  if (descriptor === '') return { url, width: null, density: 1 }

  const width = /^(\d+)w$/.exec(descriptor)?.[1]
  if (width !== undefined) return { url, width: Number(width), density: null }

  const density = /^(\d+(?:\.\d+)?)x$/.exec(descriptor)?.[1]
  if (density !== undefined) return { url, width: null, density: Number(density) }

  return null
}

/**
 * `w` 후보가 하나라도 있으면 그중 가장 넓은 것, 없으면 `x` 가 가장 큰 것. 같은 값이면 먼저 나온 후보.
 * 고를 후보가 없으면 undefined. 돌려주는 URL 은 srcset 에 적힌 그대로다(절대 URL 변환은 호출자).
 */
export function pickLargestFromSrcset(srcset: string | undefined): string | undefined {
  if (!srcset) return undefined
  const candidates = parseSrcset(srcset)

  let best: Candidate | undefined
  for (const candidate of candidates) {
    if (candidate.width === null) continue
    if (best === undefined || candidate.width > (best.width ?? 0)) best = candidate
  }
  if (best !== undefined) return best.url

  for (const candidate of candidates) {
    if (candidate.density === null) continue
    if (best === undefined || candidate.density > (best.density ?? 0)) best = candidate
  }
  return best?.url
}
