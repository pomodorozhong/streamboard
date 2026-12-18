import { useEffect, useState } from 'react'
import { applyChatEvent, isChatEvent, type ChatMessage } from '../shared/chat.ts'

/** Follows recent chat over its own Server-Sent Events stream. Each reconnect starts with a fresh snapshot. */
export function useChat(enabled: boolean): ChatMessage[] {
  const [messages, setMessages] = useState<ChatMessage[]>([])

  useEffect(() => {
    if (!enabled) return
    const es = new EventSource('/api/chat/events')
    es.onmessage = (e) => {
      const event: unknown = JSON.parse(e.data)
      if (isChatEvent(event)) setMessages((m) => applyChatEvent(m, event))
    }
    return () => es.close()
  }, [enabled])

  return messages
}
