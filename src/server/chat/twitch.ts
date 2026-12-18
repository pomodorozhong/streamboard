import { backoffMs, type ChatAdapter, type LiveChatEvent } from './adapter.ts'
import { parseIrcLine, toChatEvent } from './twitch-irc.ts'

// Reads one Twitch channel's chat over IRC on a WebSocket, logged in anonymously as `justinfanNNNNN`.
// Anonymous login needs no token or account and can only read; Twitch's developer forum describes it, but the
// official docs do not, so it can stop working without notice. The design doc (docs/chat-view.md) has the
// logged-in EventSub route that replaces it. Start the server with `CHAT=twitch:<channel>`.

export const TWITCH_IRC_URL = 'wss://irc-ws.chat.twitch.tv:443'

/** Twitch sends PING about every 5 minutes; with nothing at all for this long, treat the connection as dead. */
const SILENCE_MS = 6 * 60_000

/** The part of the WebSocket API this adapter uses, so tests can pass a fake. */
export type SocketLike = {
  send(data: string): void
  close(): void
  onopen: ((ev: unknown) => void) | null
  onmessage: ((ev: { data: unknown }) => void) | null
  onclose: ((ev: unknown) => void) | null
  onerror: ((ev: unknown) => void) | null
}

export type TwitchOptions = {
  connect?: (url: string) => SocketLike
  log?: (msg: string) => void
}

export class TwitchAnonymousAdapter implements ChatAdapter {
  readonly platform = 'twitch'
  readonly label: string
  private readonly channel: string
  private readonly connect: (url: string) => SocketLike
  private readonly log: (msg: string) => void
  private socket: SocketLike | null = null
  private attempt = 0
  private retry: ReturnType<typeof setTimeout> | undefined
  private silence: ReturnType<typeof setTimeout> | undefined
  private stopped = false
  private emit: (e: LiveChatEvent) => void = () => {}

  constructor(channel: string, opts: TwitchOptions = {}) {
    this.channel = channel.replace(/^#/, '').toLowerCase()
    if (!/^[a-z0-9_]{1,25}$/.test(this.channel)) throw new Error(`Not a Twitch channel name: ${channel}`)
    this.label = `twitch #${this.channel} (anonymous, read-only)`
    this.connect = opts.connect ?? ((url) => new WebSocket(url) as unknown as SocketLike)
    this.log = opts.log ?? ((msg) => console.log(`[chat] ${msg}`))
  }

  start(emit: (e: LiveChatEvent) => void): void {
    this.emit = emit
    this.stopped = false
    this.open()
  }

  stop(): void {
    this.stopped = true
    clearTimeout(this.retry)
    clearTimeout(this.silence)
    this.socket?.close()
    this.socket = null
  }

  private open(): void {
    const ws = this.connect(TWITCH_IRC_URL)
    this.socket = ws
    ws.onopen = () => {
      ws.send('CAP REQ :twitch.tv/tags twitch.tv/commands')
      ws.send('PASS SCHMOOPIIE')
      ws.send(`NICK justinfan${10000 + Math.floor(Math.random() * 89999)}`)
      ws.send(`JOIN #${this.channel}`)
      this.heard()
    }
    ws.onmessage = (ev) => {
      this.heard()
      for (const raw of String(ev.data).split('\r\n')) {
        const line = parseIrcLine(raw)
        if (!line) continue
        if (line.command === 'PING') ws.send(`PONG :${line.params[0] ?? 'tmi.twitch.tv'}`)
        else if (line.command === 'RECONNECT') ws.close()
        else if (line.command === 'JOIN' || line.command === 'ROOMSTATE') {
          if (this.attempt > 0) this.log(`reconnected to #${this.channel}`)
          this.attempt = 0
        } else {
          const event = toChatEvent(line)
          if (event) this.emit(event)
        }
      }
    }
    ws.onerror = () => {}
    ws.onclose = () => {
      if (this.socket !== ws) return
      this.socket = null
      clearTimeout(this.silence)
      if (this.stopped) return
      const wait = backoffMs(this.attempt++)
      this.log(`connection to #${this.channel} closed; retrying in ${wait / 1000} s`)
      this.retry = setTimeout(() => this.open(), wait)
    }
  }

  private heard(): void {
    clearTimeout(this.silence)
    this.silence = setTimeout(() => this.socket?.close(), SILENCE_MS)
  }
}
