// Serves the built page and a tiny API:
//   GET  /api/state   current state as JSON
//   GET  /api/events  Server-Sent Events, one `data:` line with the full state on every change
//   POST /api/action  apply one action (JSON body), answers with the new state
//   GET  /api/chat/events  Server-Sent Events for recent chat: a snapshot of the last 50 messages, then one event
//                          per new, deleted or cleared message (see src/shared/chat.ts). Separate from the board.
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { extname, join, normalize, resolve } from 'node:path'
import type { ChatEvent } from '../shared/chat.ts'
import { parseAction, type State } from '../shared/state.ts'
import { chatAdapterFrom } from './chat/index.ts'
import { ChatHub } from './chat/hub.ts'
import { Store } from './store.ts'

const root = resolve(import.meta.dirname, '../..')
const distDir = join(root, 'dist')
const port = Number(process.env.PORT ?? 4321)
const host = process.env.HOST ?? '0.0.0.0'
const store = new Store(process.env.STATE_FILE ?? join(root, 'data', 'state.json'))
const chat = new ChatHub()
const chatAdapter = chatAdapterFrom(process.env.CHAT)

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

async function readBody(req: IncomingMessage, limit = 64 * 1024): Promise<string> {
  let size = 0
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw new Error('body too large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function events(req: IncomingMessage, res: ServerResponse): void {
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-store',
    connection: 'keep-alive',
  })
  const send = (s: State) => res.write(`data: ${JSON.stringify({ state: s, serverNow: Date.now() })}\n\n`)
  send(store.get())
  const unsubscribe = store.subscribe(send)
  // A comment line every 20s keeps proxies and OBS from dropping an idle stream.
  const ping = setInterval(() => res.write(': ping\n\n'), 20_000)
  req.on('close', () => {
    clearInterval(ping)
    unsubscribe()
  })
}

function chatEvents(req: IncomingMessage, res: ServerResponse): void {
  res.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-store',
    connection: 'keep-alive',
  })
  const send = (e: ChatEvent) => res.write(`data: ${JSON.stringify(e)}\n\n`)
  send(chat.snapshot())
  const unsubscribe = chat.subscribe(send)
  const ping = setInterval(() => res.write(': ping\n\n'), 20_000)
  req.on('close', () => {
    clearInterval(ping)
    unsubscribe()
  })
}

async function action(req: IncomingMessage, res: ServerResponse): Promise<void> {
  let parsed: unknown
  try {
    parsed = JSON.parse(await readBody(req))
  } catch {
    return sendJson(res, 400, { error: 'invalid JSON' })
  }
  const a = parseAction(parsed)
  if (!a) return sendJson(res, 400, { error: 'unknown action' })
  sendJson(res, 200, { state: store.apply(a), serverNow: Date.now() })
}

async function staticFile(url: URL, res: ServerResponse): Promise<void> {
  const rel = normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '')
  let file = join(distDir, rel)
  if (!file.startsWith(distDir)) return sendJson(res, 404, { error: 'not found' })
  try {
    if ((await stat(file)).isDirectory()) file = join(file, 'index.html')
  } catch {
    file = join(distDir, 'index.html')
  }
  try {
    await stat(file)
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' })
    return void res.end('Not built yet: run `npm run build`, or use `npm run dev`.')
  }
  const isHtml = file.endsWith('.html')
  res.writeHead(200, {
    'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
    'cache-control': isHtml ? 'no-store' : 'public, max-age=31536000, immutable',
  })
  createReadStream(file).pipe(res)
}

await store.load()
if (chatAdapter) {
  chatAdapter.start((e) => chat.push(e))
  console.log(`chat: ${chatAdapter.label}`)
}

createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost')
  const route = `${req.method} ${url.pathname}`
  if (route === 'GET /api/state') return sendJson(res, 200, { state: store.get(), serverNow: Date.now() })
  if (route === 'GET /api/events') return events(req, res)
  if (route === 'POST /api/action') return void action(req, res)
  if (route === 'GET /api/chat/events') return chatEvents(req, res)
  if (url.pathname.startsWith('/api/')) return sendJson(res, 404, { error: 'not found' })
  if (req.method === 'GET' || req.method === 'HEAD') return void staticFile(url, res)
  res.writeHead(405).end()
}).listen(port, host, () => {
  console.log(`streamboard on http://localhost:${port}  (mirror: http://localhost:${port}/?mirror)`)
})
