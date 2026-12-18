import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LiveChatEvent } from './adapter.ts'
import { backoffMs } from './adapter.ts'
import { FakeAdapter, sampleMessage, splitEmotes } from './fake.ts'
import { chatAdapterFrom } from './index.ts'
import { TwitchAnonymousAdapter, type SocketLike } from './twitch.ts'

afterEach(() => vi.useRealTimers())

describe('chatAdapterFrom', () => {
  it('reads the CHAT setting', () => {
    expect(chatAdapterFrom(undefined)).toBeNull()
    expect(chatAdapterFrom(' ')).toBeNull()
    expect(chatAdapterFrom('fake')?.platform).toBe('fake')
    expect(chatAdapterFrom('twitch:SomeChannel')?.label).toContain('#somechannel')
    expect(() => chatAdapterFrom('youtube:abc')).toThrow(/Unknown CHAT/)
    expect(() => chatAdapterFrom('twitch:bad name!')).toThrow(/Not a Twitch channel/)
  })
})

describe('backoffMs', () => {
  it('doubles from 1 s up to 60 s', () => {
    expect([0, 1, 2, 5, 6, 20].map(backoffMs)).toEqual([1000, 2000, 4000, 32000, 60000, 60000])
  })
})

describe('FakeAdapter', () => {
  it('fills the view at once, then sends one message per tick and sometimes a delete', () => {
    vi.useFakeTimers()
    const events: LiveChatEvent[] = []
    const fake = new FakeAdapter(1000)
    fake.start((e) => events.push(e))
    expect(events).toHaveLength(6)
    vi.advanceTimersByTime(9000)
    expect(events).toHaveLength(15)
    expect(events.at(-1)).toEqual({ type: 'delete', id: 'fake-13' })
    fake.stop()
    vi.advanceTimersByTime(5000)
    expect(events).toHaveLength(15)
  })

  it('covers emotes, CJK text, long names and missing colours', () => {
    const all = Array.from({ length: 12 }, (_, i) => sampleMessage(i, 0))
    expect(all.some((m) => m.parts.some((p) => p.type === 'emote'))).toBe(true)
    expect(all.some((m) => /[一-鿿぀-ヿ]/.test(m.parts.map((p) => p.text).join('')))).toBe(true)
    expect(all.some((m) => m.author.name.length > 40)).toBe(true)
    expect(all.some((m) => m.author.color === undefined)).toBe(true)
    expect(new Set(all.map((m) => m.id)).size).toBe(12)
  })

  it('splits emote words out of the text', () => {
    expect(splitEmotes('hi PogFace there').map((p) => p.type)).toEqual(['text', 'emote', 'text'])
  })
})

class FakeSocket implements SocketLike {
  sent: string[] = []
  closed = false
  onopen: ((ev: unknown) => void) | null = null
  onmessage: ((ev: { data: unknown }) => void) | null = null
  onclose: ((ev: unknown) => void) | null = null
  onerror: ((ev: unknown) => void) | null = null
  send(data: string) {
    this.sent.push(data)
  }
  close() {
    if (this.closed) return
    this.closed = true
    this.onclose?.({})
  }
  receive(...lines: string[]) {
    this.onmessage?.({ data: lines.join('\r\n') + '\r\n' })
  }
}

describe('TwitchAnonymousAdapter', () => {
  const setup = () => {
    const sockets: FakeSocket[] = []
    const events: LiveChatEvent[] = []
    const logs: string[] = []
    const adapter = new TwitchAnonymousAdapter('#SomeChannel', {
      connect: () => {
        const s = new FakeSocket()
        sockets.push(s)
        return s
      },
      log: (m) => logs.push(m),
    })
    adapter.start((e) => events.push(e))
    sockets[0].onopen?.({})
    return { adapter, sockets, events, logs }
  }

  it('logs in anonymously, asks for tags, and joins the channel', () => {
    vi.useFakeTimers()
    const { sockets, adapter } = setup()
    expect(sockets[0].sent[0]).toBe('CAP REQ :twitch.tv/tags twitch.tv/commands')
    expect(sockets[0].sent[2]).toMatch(/^NICK justinfan\d+$/)
    expect(sockets[0].sent[3]).toBe('JOIN #somechannel')
    adapter.stop()
  })

  it('answers PING and passes chat lines on as events', () => {
    vi.useFakeTimers()
    const { sockets, events, adapter } = setup()
    sockets[0].receive('PING :tmi.twitch.tv', '@id=m1;user-id=7;display-name=Ann :ann!ann@ann.tmi.twitch.tv PRIVMSG #somechannel :hello')
    expect(sockets[0].sent.at(-1)).toBe('PONG :tmi.twitch.tv')
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ type: 'message', message: { id: 'm1', author: { name: 'Ann' } } })
    adapter.stop()
  })

  it('reconnects with a growing delay after a drop or a RECONNECT, and stops for good on stop()', () => {
    vi.useFakeTimers()
    const { sockets, adapter, logs } = setup()
    sockets[0].receive(':tmi.twitch.tv RECONNECT')
    expect(sockets[0].closed).toBe(true)
    vi.advanceTimersByTime(999)
    expect(sockets).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(sockets).toHaveLength(2)
    sockets[1].close()
    vi.advanceTimersByTime(2000)
    expect(sockets).toHaveLength(3)
    // A successful JOIN resets the delay.
    sockets[2].onopen?.({})
    sockets[2].receive(':justinfan1!justinfan1@justinfan1.tmi.twitch.tv JOIN #somechannel')
    expect(logs.at(-1)).toBe('reconnected to #somechannel')
    adapter.stop()
    vi.advanceTimersByTime(120_000)
    expect(sockets).toHaveLength(3)
  })

  it('treats six silent minutes as a dead connection', () => {
    vi.useFakeTimers()
    const { sockets, adapter } = setup()
    vi.advanceTimersByTime(6 * 60_000)
    expect(sockets[0].closed).toBe(true)
    adapter.stop()
  })
})
