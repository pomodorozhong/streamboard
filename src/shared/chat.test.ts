import { describe, expect, it } from 'vitest'
import { applyChatEvent, isChatEvent, nameColor, type ChatMessage } from './chat.ts'

const msg = (id: string, authorId = 'u1'): ChatMessage => ({
  id,
  platform: 'fake',
  at: 0,
  author: { id: authorId, name: authorId, badges: [] },
  parts: [{ type: 'text', text: id }],
})

describe('applyChatEvent', () => {
  it('appends messages and keeps only the newest `limit`', () => {
    let list: ChatMessage[] = []
    for (let i = 0; i < 5; i++) list = applyChatEvent(list, { type: 'message', message: msg(`m${i}`) }, 3)
    expect(list.map((m) => m.id)).toEqual(['m2', 'm3', 'm4'])
  })

  it('does not change the list it was given', () => {
    const list = [msg('a')]
    applyChatEvent(list, { type: 'message', message: msg('b') })
    expect(list).toHaveLength(1)
  })

  it('replaces the list with a snapshot, cut to the limit', () => {
    const list = applyChatEvent([msg('old')], { type: 'snapshot', messages: [msg('a'), msg('b'), msg('c')] }, 2)
    expect(list.map((m) => m.id)).toEqual(['b', 'c'])
  })

  it('deletes one message by id', () => {
    const list = applyChatEvent([msg('a'), msg('b')], { type: 'delete', id: 'a' })
    expect(list.map((m) => m.id)).toEqual(['b'])
  })

  it('clears one author, or everyone', () => {
    const list = [msg('a', 'u1'), msg('b', 'u2'), msg('c', 'u1')]
    expect(applyChatEvent(list, { type: 'clear', authorId: 'u1' }).map((m) => m.id)).toEqual(['b'])
    expect(applyChatEvent(list, { type: 'clear' })).toEqual([])
  })
})

describe('nameColor', () => {
  it('keeps colours that are light enough to read over the stream', () => {
    expect(nameColor('#FF7F50', 'x')).toBe('#ff7f50')
    expect(nameColor('#00ff7f', 'x')).toBe('#00ff7f')
  })

  it('lifts dark colours toward white', () => {
    const lifted = nameColor('#000080', 'x')
    expect(lifted).not.toBe('#000080')
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(lifted.slice(i, i + 2), 16))
    expect(0.299 * r + 0.587 * g + 0.114 * b).toBeGreaterThanOrEqual(109.5)
    // It stays blue rather than turning grey.
    expect(b).toBeGreaterThan(r)
  })

  it('gives a name without a colour the same colour every time', () => {
    expect(nameColor(undefined, 'lurker42')).toBe(nameColor('', 'Lurker42'))
    expect(nameColor('not a colour', 'lurker42')).toMatch(/^#[0-9a-f]{6}$/)
  })
})

describe('isChatEvent', () => {
  it('accepts the four event types only', () => {
    expect(isChatEvent({ type: 'snapshot', messages: [] })).toBe(true)
    expect(isChatEvent({ type: 'clear' })).toBe(true)
    expect(isChatEvent({ type: 'state' })).toBe(false)
    expect(isChatEvent(null)).toBe(false)
  })
})
