import { useState } from 'react'
import { enterToBlur } from '../enter-to-blur.ts'
import { displayMs, formatMs, isFinished, type Action, type TimerWidget } from '../../shared/state.ts'
import { useNow } from '../use-board.ts'

type Props = {
  widget: TimerWidget
  mirror: boolean
  clockOffset: number
  send: (a: Action) => void
}

/** Parses "25", "25:00", or "1:30:00" into milliseconds. */
function parseDuration(text: string): number | null {
  const parts = text.trim().split(':').map((p) => Number(p))
  if (parts.length === 0 || parts.length > 3 || parts.some((n) => !Number.isFinite(n) || n < 0)) return null
  const [h, m, s] = parts.length === 3 ? parts : parts.length === 2 ? [0, ...parts] : [0, parts[0], 0]
  const ms = ((h * 60 + m) * 60 + s) * 1000
  return ms > 0 ? ms : null
}

export function Timer({ widget: t, mirror, clockOffset, send }: Props) {
  const now = useNow(t.running, clockOffset)
  const finished = isFinished(t, now)
  const text = formatMs(displayMs(t, now), t.mode === 'countdown')
  const [draft, setDraft] = useState<string | null>(null)

  // Monospace digits are about 0.6em wide. "25:00" keeps the full size; longer text such as
  // "-12:34" or "1:00:00" shrinks to stay on one line.
  const perChar = (text.length * 0.6).toFixed(2)
  const fontSize = mirror
    ? `min(28vw, 40vh, calc(94vw / ${perChar}))`
    : `min(26vw, 9rem, calc((100vw - 4rem) / ${perChar}))`

  const display = (
    <div
      className={`whitespace-nowrap font-mono font-bold leading-none tabular-nums tracking-tight transition-colors ${
        finished ? 'text-rose-400 animate-pulse' : 'text-white'
      }`}
      style={{ fontSize }}
    >
      {text}
    </div>
  )

  if (mirror) return display

  const commitDraft = () => {
    if (draft !== null) {
      const ms = parseDuration(draft)
      if (ms !== null) send({ type: 'timer.setDuration', id: t.id, durationMs: ms })
    }
    setDraft(null)
  }

  const btn = 'rounded-2xl px-4 py-4 text-lg font-semibold active:scale-95 transition'

  return (
    <div className="flex flex-col items-center gap-5">
      {display}

      <div className="grid w-full grid-cols-2 gap-3">
        <button
          className={`${btn} ${t.running ? 'bg-amber-500 text-black' : 'bg-emerald-500 text-black'}`}
          onClick={() => send({ type: t.running ? 'timer.pause' : 'timer.start', id: t.id })}
        >
          {t.running ? 'Pause' : finished && !t.overtime ? 'Restart' : 'Start'}
        </button>
        <button className={`${btn} bg-neutral-800 text-white`} onClick={() => send({ type: 'timer.reset', id: t.id })}>
          Reset
        </button>
      </div>

      <div className="flex w-full items-center gap-3">
        <div className="flex rounded-xl bg-neutral-800 p-1 text-sm">
          {(['countdown', 'stopwatch'] as const).map((mode) => (
            <button
              key={mode}
              className={`rounded-lg px-3 py-2 capitalize ${t.mode === mode ? 'bg-neutral-600 text-white' : 'text-neutral-400'}`}
              onClick={() => send({ type: 'timer.setMode', id: t.id, mode })}
            >
              {mode}
            </button>
          ))}
        </div>
        {t.mode === 'countdown' && (
          <input
            aria-label="Countdown length"
            inputMode="numeric"
            className="min-w-0 flex-1 rounded-xl bg-neutral-800 px-3 py-2 text-center font-mono text-white outline-none focus:ring-2 focus:ring-emerald-500"
            value={draft ?? formatMs(t.durationMs, true)}
            onFocus={(e) => {
              setDraft(formatMs(t.durationMs, true))
              e.currentTarget.select()
            }}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitDraft}
            onKeyDown={enterToBlur}
          />
        )}
      </div>

      {t.mode === 'countdown' && (
        <label className="flex w-full cursor-pointer items-center justify-between gap-3 px-1 text-sm text-neutral-300">
          Keep counting past 0
          <input
            type="checkbox"
            role="switch"
            className="peer sr-only"
            checked={t.overtime === true}
            onChange={(e) => send({ type: 'timer.setOvertime', id: t.id, overtime: e.target.checked })}
          />
          <span
            aria-hidden
            className="relative h-7 w-12 shrink-0 rounded-full bg-neutral-700 transition peer-checked:bg-emerald-500 peer-focus-visible:ring-2 peer-focus-visible:ring-emerald-300 after:absolute after:left-1 after:top-1 after:size-5 after:rounded-full after:bg-white after:transition peer-checked:after:translate-x-5"
          />
        </label>
      )}
    </div>
  )
}
