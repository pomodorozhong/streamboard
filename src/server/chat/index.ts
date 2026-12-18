import type { ChatAdapter } from './adapter.ts'
import { FakeAdapter } from './fake.ts'
import { TwitchAnonymousAdapter } from './twitch.ts'

/**
 * Picks the chat source from the `CHAT` setting:
 *   (unset)            no chat; the page shows none
 *   fake               made-up messages, no account or network needed
 *   twitch:<channel>   that channel's Twitch chat, read anonymously
 */
export function chatAdapterFrom(setting: string | undefined): ChatAdapter | null {
  const value = setting?.trim()
  if (!value) return null
  if (value === 'fake') return new FakeAdapter()
  const twitch = /^twitch:(.+)$/.exec(value)
  if (twitch) return new TwitchAnonymousAdapter(twitch[1])
  throw new Error(`Unknown CHAT setting "${value}": use fake or twitch:<channel>`)
}
