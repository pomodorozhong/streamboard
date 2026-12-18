import type { ChatEvent, ChatPlatform } from '../../shared/chat.ts'

/** Every event an adapter can send; the hub makes the `snapshot` itself. */
export type LiveChatEvent = Exclude<ChatEvent, { type: 'snapshot' }>

/**
 * Reads one platform's chat and turns it into `ChatMessage`s. An adapter logs in, reconnects by itself
 * after a drop (with a growing delay), and never throws out of `start`: it logs and retries instead.
 */
export interface ChatAdapter {
  readonly platform: ChatPlatform
  /** A short description for the startup log, such as "twitch #somechannel (anonymous)". */
  readonly label: string
  start(emit: (event: LiveChatEvent) => void): void
  stop(): void
}

/** 1 s, 2 s, 4 s, … up to 60 s: how long to wait before reconnect attempt `n` (0-based). */
export function backoffMs(attempt: number): number {
  return Math.min(60_000, 1000 * 2 ** Math.min(attempt, 6))
}
