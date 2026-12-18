import { applyChatEvent, CHAT_HISTORY, type ChatEvent, type ChatMessage } from '../../shared/chat.ts'
import type { LiveChatEvent } from './adapter.ts'

/** Keeps the last few chat messages in memory (never on disk) and passes each event on to every listener. */
export class ChatHub {
  private messages: ChatMessage[] = []
  private listeners = new Set<(e: ChatEvent) => void>()
  private readonly limit: number

  constructor(limit = CHAT_HISTORY) {
    this.limit = limit
  }

  snapshot(): ChatEvent {
    return { type: 'snapshot', messages: this.messages }
  }

  push(event: LiveChatEvent): void {
    const next = applyChatEvent(this.messages, event, this.limit)
    // A delete or clear that matched nothing changes nothing, so it is not sent on.
    if (event.type !== 'message' && next.length === this.messages.length) return
    this.messages = next
    for (const fn of this.listeners) fn(event)
  }

  subscribe(fn: (e: ChatEvent) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }
}
