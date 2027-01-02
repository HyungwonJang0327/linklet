import { describe, expect, it, vi } from 'vitest'

import { readBodyWithin } from './read-body'

/** 1바이트 조각을 계속 내주는 스트림 — 얼마나 읽혔는지 센다 */
function endlessStream() {
  const cancel = vi.fn()
  let pulled = 0
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulled += 1
      controller.enqueue(Uint8Array.from([pulled % 256]))
    },
    cancel,
  })
  return { stream, cancel, pulledCount: () => pulled }
}

const streamOf = (...chunks: number[][]) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(Uint8Array.from(chunk))
      controller.close()
    },
  })

describe('readBodyWithin', () => {
  it('나뉘어 온 조각을 순서대로 합친다 — 상한과 같은 크기까지', async () => {
    expect([...((await readBodyWithin(streamOf([1, 2], [3]), 3, 1000)) ?? [])]).toEqual([1, 2, 3])
  })

  it('상한을 넘으면 null — 끝없는 본문도 거기서 멈추고 취소한다', async () => {
    const { stream, cancel, pulledCount } = endlessStream()

    expect(await readBodyWithin(stream, 10, 1000)).toBeNull()
    expect(cancel).toHaveBeenCalledOnce()
    expect(pulledCount()).toBeLessThan(15)
  })

  it('본문이 없으면 빈 배열', async () => {
    expect(await readBodyWithin(null, 10, 1000)).toHaveLength(0)
  })

  it('시간 안에 다 받지 못하면 던지고 취소한다 — 받은 만큼을 전부로 보지 않는다', async () => {
    const cancel = vi.fn()
    const stalled = new ReadableStream<Uint8Array>({
      start: (controller) => controller.enqueue(Uint8Array.from([1])),
      cancel,
    })
    await expect(readBodyWithin(stalled, 10, 20)).rejects.toThrow('timed out')
    expect(cancel).toHaveBeenCalledOnce()
  })
})
