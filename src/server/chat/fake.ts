import type { ChatBadge, ChatMessage, ChatPart } from '../../shared/chat.ts'
import type { ChatAdapter, LiveChatEvent } from './adapter.ts'

// A chat source that needs no account or network: it sends made-up messages that cover what real chat
// throws at the view (emotes, name colours dark and missing, long names, Chinese and Japanese text,
// /me, bits, a long line, and a moderator deleting a message). Start the server with `CHAT=fake`.

/** A small round face as an inline SVG, so the fake emotes load with no network. */
export function fakeEmoteUrl(fill: string, mouth: 'smile' | 'open' | 'flat'): string {
  const m = {
    smile: '<path d="M9 17q5 5 10 0" stroke="#222" stroke-width="2" fill="none" stroke-linecap="round"/>',
    open: '<ellipse cx="14" cy="18.5" rx="3.5" ry="3" fill="#222"/>',
    flat: '<path d="M9.5 18h9" stroke="#222" stroke-width="2" stroke-linecap="round"/>',
  }[mouth]
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28"><circle cx="14" cy="14" r="13" fill="${fill}"/><circle cx="10" cy="11" r="2" fill="#222"/><circle cx="18" cy="11" r="2" fill="#222"/>${m}</svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

const EMOTES: Record<string, string> = {
  PogFace: fakeEmoteUrl('#ffcc33', 'open'),
  HappyBlob: fakeEmoteUrl('#7ee081', 'smile'),
  Meh: fakeEmoteUrl('#9ab0ff', 'flat'),
}

const MOD: ChatBadge = { id: 'moderator', title: 'Moderator' }
const SUB: ChatBadge = { id: 'subscriber', title: 'Subscriber' }
const VIP: ChatBadge = { id: 'vip', title: 'VIP' }
const BROADCASTER: ChatBadge = { id: 'broadcaster', title: 'Broadcaster' }

type Sample = {
  name: string
  color?: string
  badges?: ChatBadge[]
  text: string
  action?: boolean
  paid?: string
}

const SAMPLES: Sample[] = [
  { name: 'pomodoro_fan', color: '#ff7f50', badges: [SUB], text: 'hello chat HappyBlob' },
  { name: '小番茄', color: '#1e90ff', text: '今天要打到第幾關？加油！' },
  { name: 'NightOwlNavy', color: '#000080', text: 'my name colour is navy, can you still read it?' },
  { name: 'ModeratorMika', color: '#00ff7f', badges: [MOD], text: 'reminder: be nice in chat Meh' },
  {
    name: 'ThisIsAVeryLongDisplayNameThatGoesOnAndOn_2026',
    badges: [SUB, VIP],
    text: 'long names should wrap or cut off without breaking the layout',
  },
  { name: 'ゆきうさぎ', color: '#ff69b4', text: 'こんばんは！ PogFace PogFace' },
  { name: 'lurker42', text: 'PogFace' },
  { name: 'pomodorozhong', color: '#9146ff', badges: [BROADCASTER], text: 'thanks for watching everyone' },
  { name: 'cheer_bot_fan', color: '#ffd700', text: 'take my bits HappyBlob', paid: '100 bits' },
  { name: 'dancer', color: '#c71585', text: 'does a little dance', action: true },
  {
    name: 'Wall_of_Text',
    color: '#228b22',
    text: 'this is a deliberately long message to see how the view wraps several lines of text when someone types a whole paragraph into chat in one go, which happens more than you would think HappyBlob',
  },
  { name: '路人甲', color: '#daa520', text: '這個計時器好可愛 Meh 哈哈哈' },
]

export function sampleMessage(n: number, now: number): ChatMessage {
  const s = SAMPLES[n % SAMPLES.length]
  return {
    id: `fake-${n}`,
    platform: 'fake',
    at: now,
    author: { id: `fake-user-${s.name}`, name: s.name, color: s.color, badges: s.badges ?? [] },
    parts: splitEmotes(s.text),
    action: s.action,
    paid: s.paid ? { label: s.paid } : undefined,
  }
}

/** Turns whole words that name a fake emote into emote parts. */
export function splitEmotes(text: string): ChatPart[] {
  const parts: ChatPart[] = []
  let buf = ''
  for (const word of text.split(/( )/)) {
    const url = EMOTES[word]
    if (url) {
      if (buf) parts.push({ type: 'text', text: buf })
      buf = ''
      parts.push({ type: 'emote', text: word, url })
    } else buf += word
  }
  if (buf) parts.push({ type: 'text', text: buf })
  return parts
}

export class FakeAdapter implements ChatAdapter {
  readonly platform = 'fake'
  readonly label: string
  private timer: ReturnType<typeof setInterval> | undefined
  private n = 0
  private readonly intervalMs: number

  constructor(intervalMs = 2500) {
    this.intervalMs = intervalMs
    this.label = `fake chat, one message every ${intervalMs} ms`
  }

  start(emit: (e: LiveChatEvent) => void): void {
    // A few at once so the view is full right away, then one at a time.
    for (let i = 0; i < 6; i++) emit({ type: 'message', message: sampleMessage(this.n++, Date.now()) })
    this.timer = setInterval(() => {
      const n = this.n++
      // Every 15th tick a moderator deletes the message before it, as Twitch's CLEARMSG does.
      if (n % 15 === 14) emit({ type: 'delete', id: `fake-${n - 1}` })
      else emit({ type: 'message', message: sampleMessage(n, Date.now()) })
    }, this.intervalMs)
  }

  stop(): void {
    clearInterval(this.timer)
  }
}
