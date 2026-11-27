import { useEffect, useState } from 'react'
import type { Action, State } from '../shared/state.ts'

type Payload = { state: State; serverNow: number }

export type Board = {
  state: State | null
  connected: boolean
  /** Server time minus this device's time, so timers match even if the phone's clock is off. */
  clockOffset: number
  send: (action: Action) => Promise<void>
}

/** Follows the server's state over Server-Sent Events. EventSource reconnects by itself. */
export function useBoard(): Board {
  const [state, setState] = useState<State | null>(null)
  const [connected, setConnected] = useState(false)
  const [clockOffset, setClockOffset] = useState(0)

  const take = (p: Payload) => {
    setState(p.state)
    setClockOffset(p.serverNow - Date.now())
  }

  useEffect(() => {
    const es = new EventSource('/api/events')
    es.onopen = () => setConnected(true)
    es.onerror = () => setConnected(false)
    es.onmessage = (e) => take(JSON.parse(e.data) as Payload)
    return () => es.close()
  }, [])

  const send = async (action: Action) => {
    const res = await fetch('/api/action', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(action),
    })
    if (res.ok) take((await res.json()) as Payload)
  }

  return { state, connected, clockOffset, send }
}

/** Re-renders ten times a second while `active` is true; returns the current server time. */
export function useNow(active: boolean, offset: number): number {
  const [, setTick] = useState(0)
  useEffect(() => {
    if (!active) return
    const id = setInterval(() => setTick((n) => n + 1), 100)
    return () => clearInterval(id)
  }, [active])
  return Date.now() + offset
}
