import { describe, expect, it } from 'vitest'
import type { ChatEvent, ChatMessage } from '../../shared/chat.ts'
import { ChatHub } from './hub.ts'

const msg = (id: string): ChatMessage => ({
  id,
  platform: 'fake',
  at: 0,
  author: { id: 'u', name: 'u', badges: [] },
  parts: [],
})

describe('ChatHub', () => {
  it('starts each listener from a snapshot of the last `limit` messages', () => {
    const hub = new ChatHub(2)
    for (const id of ['a', 'b', 'c']) hub.push({ type: 'message', message: msg(id) })
    const snap = hub.snapshot()
    expect(snap.type === 'snapshot' && snap.messages.map((m) => m.id)).toEqual(['b', 'c'])
  })

  it('passes each event to every listener until it unsubscribes', () => {
    const hub = new ChatHub()
    const seen: ChatEvent[] = []
    const off = hub.subscribe((e) => seen.push(e))
    hub.push({ type: 'message', message: msg('a') })
    hub.push({ type: 'delete', id: 'a' })
    off()
    hub.push({ type: 'message', message: msg('b') })
    expect(seen.map((e) => e.type)).toEqual(['message', 'delete'])
  })

  it('does not pass on a delete or clear that matched nothing', () => {
    const hub = new ChatHub()
    const seen: ChatEvent[] = []
    hub.subscribe((e) => seen.push(e))
    hub.push({ type: 'delete', id: 'missing' })
    hub.push({ type: 'clear' })
    expect(seen).toEqual([])
  })
})
