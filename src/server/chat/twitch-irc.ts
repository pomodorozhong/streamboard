import type { ChatBadge, ChatMessage, ChatPart } from '../../shared/chat.ts'
import type { LiveChatEvent } from './adapter.ts'

// Turns Twitch IRC lines (https://dev.twitch.tv/docs/chat/irc/, tags in https://dev.twitch.tv/docs/chat/irc/#irc-tags)
// into chat events. Pure functions, so the tests can feed them recorded lines.

export type IrcLine = {
  tags: Record<string, string>
  /** `nick!user@host` or `tmi.twitch.tv`, without the leading colon. */
  prefix: string
  command: string
  params: string[]
}

const TAG_ESCAPES: Record<string, string> = { ':': ';', s: ' ', '\\': '\\', r: '\r', n: '\n' }

/** IRCv3 tag values escape `;`, space, `\`, CR and LF. */
export function unescapeTag(v: string): string {
  return v.replace(/\\(.?)/g, (_, c: string) => TAG_ESCAPES[c] ?? c)
}

export function parseIrcLine(line: string): IrcLine | null {
  let rest = line.replace(/\r?\n$/, '')
  if (!rest) return null
  const tags: Record<string, string> = {}
  if (rest.startsWith('@')) {
    const end = rest.indexOf(' ')
    if (end < 0) return null
    for (const pair of rest.slice(1, end).split(';')) {
      const eq = pair.indexOf('=')
      if (eq < 0) tags[pair] = ''
      else tags[pair.slice(0, eq)] = unescapeTag(pair.slice(eq + 1))
    }
    rest = rest.slice(end + 1)
  }
  let prefix = ''
  if (rest.startsWith(':')) {
    const end = rest.indexOf(' ')
    if (end < 0) return null
    prefix = rest.slice(1, end)
    rest = rest.slice(end + 1)
  }
  const params: string[] = []
  while (rest) {
    if (rest.startsWith(':')) {
      params.push(rest.slice(1))
      break
    }
    const end = rest.indexOf(' ')
    if (end < 0) {
      params.push(rest)
      break
    }
    params.push(rest.slice(0, end))
    rest = rest.slice(end + 1)
  }
  const command = params.shift()
  return command ? { tags, prefix, command, params } : null
}

/** Twitch's emote CDN, from the `template` field of Get Global Emotes. `default` picks the animated version when there is one. */
export function twitchEmoteUrl(id: string): string {
  return `https://static-cdn.jtvnw.net/emoticons/v2/${encodeURIComponent(id)}/default/dark/2.0`
}

/**
 * Splits a message into text and emotes using the `emotes` tag, such as `25:0-4,12-16/1902:6-10`.
 * Positions count Unicode code points, not UTF-16 units, so emoji and CJK before an emote do not shift it.
 */
export function splitTwitchEmotes(text: string, emotesTag: string | undefined): ChatPart[] {
  const chars = Array.from(text)
  const ranges: { start: number; end: number; id: string }[] = []
  for (const group of (emotesTag ?? '').split('/')) {
    const [id, spans] = group.split(':')
    if (!id || !spans) continue
    for (const span of spans.split(',')) {
      const [start, end] = span.split('-').map(Number)
      if (Number.isInteger(start) && Number.isInteger(end) && start <= end && end < chars.length) ranges.push({ start, end, id })
    }
  }
  ranges.sort((a, b) => a.start - b.start)
  const parts: ChatPart[] = []
  let pos = 0
  for (const r of ranges) {
    if (r.start < pos) continue // overlapping ranges: keep the first
    if (r.start > pos) parts.push({ type: 'text', text: chars.slice(pos, r.start).join('') })
    parts.push({ type: 'emote', text: chars.slice(r.start, r.end + 1).join(''), url: twitchEmoteUrl(r.id) })
    pos = r.end + 1
  }
  if (pos < chars.length) parts.push({ type: 'text', text: chars.slice(pos).join('') })
  return parts
}

const BADGE_TITLES: Record<string, string> = {
  broadcaster: 'Broadcaster',
  moderator: 'Moderator',
  vip: 'VIP',
  subscriber: 'Subscriber',
  founder: 'Founder',
  partner: 'Verified',
  staff: 'Twitch staff',
}

/**
 * `broadcaster/1,subscriber/12` → badges. Anonymous IRC gives only the set and version; badge images need the
 * Get Chat Badges API and a token, so the page draws known sets as small labels and skips the rest.
 */
export function parseBadges(tag: string | undefined): ChatBadge[] {
  const badges: ChatBadge[] = []
  for (const pair of (tag ?? '').split(',')) {
    const [set] = pair.split('/')
    if (set && BADGE_TITLES[set]) badges.push({ id: set, title: BADGE_TITLES[set] })
  }
  return badges
}

/** One IRC line → a chat event, or null for lines the view does not need (joins, notices, pings). */
export function toChatEvent(line: IrcLine, now = Date.now()): LiveChatEvent | null {
  const t = line.tags
  switch (line.command) {
    case 'PRIVMSG': {
      let text = line.params[1] ?? ''
      // `/me` arrives wrapped as \x01ACTION …\x01; emote positions count from after the wrapper.
      const me = text.startsWith('\x01ACTION ') && text.endsWith('\x01')
      if (me) text = text.slice(8, -1)
      const login = line.prefix.split('!')[0]
      const sent = Number(t['tmi-sent-ts'])
      const bits = Number(t.bits)
      const message: ChatMessage = {
        id: t.id || `twitch-${now}-${Math.random().toString(36).slice(2, 8)}`,
        platform: 'twitch',
        at: Number.isFinite(sent) && sent > 0 ? sent : now,
        author: {
          id: t['user-id'] || login,
          name: t['display-name'] || login,
          color: t.color || undefined,
          badges: parseBadges(t.badges),
        },
        parts: splitTwitchEmotes(text, t.emotes),
      }
      if (me) message.action = true
      if (bits > 0) message.paid = { label: `${bits} bits` }
      return { type: 'message', message }
    }
    case 'CLEARMSG':
      return t['target-msg-id'] ? { type: 'delete', id: t['target-msg-id'] } : null
    case 'CLEARCHAT':
      return t['target-user-id'] ? { type: 'clear', authorId: t['target-user-id'] } : { type: 'clear' }
    default:
      return null
  }
}
