import type { Action, Widget, WidgetKind } from '../shared/state.ts'
import { ChatView } from './chat-view.tsx'
import { mirror, showChat } from './mode.ts'
import { useBoard } from './use-board.ts'
import { useChat } from './use-chat.ts'
import { GoalLine } from './widgets/goal-line.tsx'
import { Tally } from './widgets/tally.tsx'
import { Timer } from './widgets/timer.tsx'

function WidgetView({ widget, clockOffset, send }: { widget: Widget; clockOffset: number; send: (a: Action) => void }) {
  switch (widget.kind) {
    case 'timer':
      return <Timer widget={widget} mirror={mirror} clockOffset={clockOffset} send={send} />
    case 'text':
      return <GoalLine widget={widget} mirror={mirror} send={send} />
    case 'tally':
      return <Tally widget={widget} mirror={mirror} send={send} />
  }
}

export default function App() {
  const { state, connected, clockOffset, send: sendAsync } = useBoard()
  const send = (a: Action) => void sendAsync(a)
  const chat = useChat(mirror && showChat)

  if (mirror) {
    return (
      <main className="flex h-dvh flex-col items-center gap-[4vh] p-[4vh]">
        <div className="flex w-full flex-1 flex-col items-center justify-center gap-[4vh]">
          {state?.widgets.map((w) => <WidgetView key={w.id} widget={w} clockOffset={clockOffset} send={send} />)}
        </div>
        <ChatView messages={chat} />
      </main>
    )
  }

  const add = (kind: WidgetKind) => send({ type: 'widget.add', kind, id: `${kind}-${crypto.randomUUID().slice(0, 8)}` })
  const small = 'rounded-lg px-2.5 py-1 text-neutral-400 hover:text-white disabled:opacity-30'

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col gap-4 px-4 pb-10 pt-[max(1rem,env(safe-area-inset-top))]">
      <header className="flex items-center justify-between text-sm text-neutral-400">
        <span className="font-semibold tracking-wide text-neutral-300">streamboard</span>
        <span className="flex items-center gap-2">
          <span className={`size-2 rounded-full ${connected ? 'bg-emerald-400' : 'bg-rose-500'}`} />
          {connected ? 'Live' : 'Reconnecting…'}
          <a className="ml-2 underline decoration-neutral-600 underline-offset-4" href="/?mirror" target="_blank">
            Mirror
          </a>
        </span>
      </header>

      {state === null && <p className="py-20 text-center text-neutral-500">Connecting to the server…</p>}

      {state?.widgets.map((w, i) => (
        <section key={w.id} className="rounded-3xl bg-neutral-900 p-4 ring-1 ring-white/5">
          <WidgetView widget={w} clockOffset={clockOffset} send={send} />
          <div className="mt-3 flex justify-end gap-1 border-t border-white/5 pt-2 text-sm">
            <button className={small} aria-label="Move up" disabled={i === 0} onClick={() => send({ type: 'widget.move', id: w.id, by: -1 })}>
              ↑
            </button>
            <button
              className={small}
              aria-label="Move down"
              disabled={i === state.widgets.length - 1}
              onClick={() => send({ type: 'widget.move', id: w.id, by: 1 })}
            >
              ↓
            </button>
            <button
              className={`${small} hover:text-rose-400`}
              onClick={() => confirm(`Remove this ${w.kind}?`) && send({ type: 'widget.remove', id: w.id })}
            >
              Remove
            </button>
          </div>
        </section>
      ))}

      {state && (
        <div className="grid grid-cols-3 gap-3">
          <button className="rounded-2xl border border-dashed border-neutral-700 py-3 text-neutral-400" onClick={() => add('timer')}>
            + Timer
          </button>
          <button className="rounded-2xl border border-dashed border-neutral-700 py-3 text-neutral-400" onClick={() => add('text')}>
            + Text line
          </button>
          <button className="rounded-2xl border border-dashed border-neutral-700 py-3 text-neutral-400" onClick={() => add('tally')}>
            + Tally
          </button>
        </div>
      )}
    </main>
  )
}
