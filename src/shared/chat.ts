// Recent chat, shared by the server (which reads it from a platform) and the OBS page (which shows it).
// Chat is not part of the board `State`: it is never saved to disk and has its own update stream,
// `GET /api/chat/events`, so a busy chat does not resend or rewrite the whole board.

export type ChatPlatform = 'twitch' | 'youtube' | 'fake'

/** One piece of a message: plain text, or an emote image with the text it replaces (used as alt text). */
export type ChatPart = { type: 'text'; text: string } | { type: 'emote'; text: string; url: string }

/** A badge next to the name. `url` is an image when the platform gives one; otherwise the page draws `id` as a small label. */
export type ChatBadge = { id: string; title: string; url?: string }

export type ChatMessage = {
  /** Unique per platform; used to delete a message a moderator removed. */
  id: string
  platform: ChatPlatform
  /** When the platform says it was sent, in ms since 1970. */
  at: number
  author: {
    id: string
    name: string
    /** `#rrggbb` as the platform gives it, or missing when the user never set one. */
    color?: string
    badges: ChatBadge[]
  }
  parts: ChatPart[]
  /** `/me` on Twitch: the page shows the whole line in the name colour. */
  action?: boolean
  /** Bits on Twitch, a Super Chat or Super Sticker on YouTube, already formatted, such as "100 bits" or "$5.00". */
  paid?: { label: string; tier?: number }
}

/** What `GET /api/chat/events` sends, one JSON object per `data:` line. */
export type ChatEvent =
  | { type: 'snapshot'; messages: ChatMessage[] }
  | { type: 'message'; message: ChatMessage }
  /** A moderator deleted one message. */
  | { type: 'delete'; id: string }
  /** A moderator cleared the chat (no `authorId`) or timed out or banned one user. */
  | { type: 'clear'; authorId?: string }

/** How many messages the server keeps and the page can show. */
export const CHAT_HISTORY = 50

/** Applies one event to a list of messages, keeping at most `limit`, oldest first. */
export function applyChatEvent(messages: ChatMessage[], event: ChatEvent, limit = CHAT_HISTORY): ChatMessage[] {
  switch (event.type) {
    case 'snapshot':
      return event.messages.slice(-limit)
    case 'message': {
      const next = messages.length >= limit ? messages.slice(messages.length - limit + 1) : messages.slice()
      next.push(event.message)
      return next
    }
    case 'delete':
      return messages.filter((m) => m.id !== event.id)
    case 'clear':
      return event.authorId === undefined ? [] : messages.filter((m) => m.author.id !== event.authorId)
  }
}

/** Names without a colour get one picked from the name, so the same person keeps the same colour. */
const DEFAULT_COLORS = ['#ff4f4f', '#4f8bff', '#3fd17a', '#ff8c3a', '#c26bff', '#2ad4d4', '#ff6fb5', '#e6c229']

/**
 * The colour to draw a name in. Dark colours are lifted toward white, because the OBS page sits on top of
 * the stream with no background of its own and a navy or black name would vanish.
 */
export function nameColor(color: string | undefined, name: string): string {
  const hex = color && /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : undefined
  if (!hex) {
    let h = 0
    for (const ch of name.toLowerCase()) h = (h * 31 + ch.codePointAt(0)!) >>> 0
    return DEFAULT_COLORS[h % DEFAULT_COLORS.length]
  }
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
  // Perceived lightness (Rec. 601 luma), 0 to 255.
  const luma = 0.299 * r + 0.587 * g + 0.114 * b
  const MIN = 110
  if (luma >= MIN) return hex
  // Mix with white just enough to reach the minimum lightness.
  const t = (MIN - luma) / (255 - luma)
  const mix = (c: number) => Math.round(c + (255 - c) * t).toString(16).padStart(2, '0')
  return `#${mix(r)}${mix(g)}${mix(b)}`
}

export function isChatEvent(v: unknown): v is ChatEvent {
  if (typeof v !== 'object' || v === null) return false
  const t = (v as { type?: unknown }).type
  return t === 'snapshot' || t === 'message' || t === 'delete' || t === 'clear'
}
