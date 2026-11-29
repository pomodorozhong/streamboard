import { useState } from 'react'
import { enterToBlur } from '../enter-to-blur.ts'
import type { Action, TallyWidget } from '../../shared/state.ts'

type Props = {
  widget: TallyWidget
  mirror: boolean
  send: (a: Action) => void
}

/** A number field that keeps a local draft while focused and commits on blur. */
function NumberField({
  label,
  value,
  placeholder,
  onCommit,
}: {
  label: string
  value: string
  placeholder?: string
  onCommit: (text: string) => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <label className="flex min-w-0 flex-1 items-center gap-2 text-neutral-400">
      {label}
      <input
        aria-label={label}
        inputMode="numeric"
        placeholder={placeholder}
        className="min-w-0 flex-1 rounded-xl bg-neutral-800 px-3 py-2 text-center font-mono text-white outline-none placeholder:text-neutral-600 focus:ring-2 focus:ring-emerald-500"
        value={draft ?? value}
        onFocus={(e) => {
          setDraft(value)
          e.currentTarget.select()
        }}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (draft !== null && draft !== value) onCommit(draft.trim())
          setDraft(null)
        }}
        onKeyDown={enterToBlur}
      />
    </label>
  )
}

export function Tally({ widget: w, mirror, send }: Props) {
  const [label, setLabel] = useState<string | null>(null)
  const [confirmingReset, setConfirmingReset] = useState(false)
  const reached = w.goal !== null && w.count >= w.goal
  const step = w.step ?? 1
  // Monospace digits are about 0.6em wide, so shrink the font as "count / goal" gets longer to keep it on one line.
  const chars = String(w.count).length + (w.goal === null ? 0 : 3 + String(w.goal).length)
  const fit = (width: string, max: string) => `min(${max}, calc(${width} / ${(chars * 0.62).toFixed(2)}))`

  const number = (
    <span className={`whitespace-nowrap font-mono font-bold tabular-nums ${reached ? 'text-emerald-400' : 'text-white'}`}>
      {w.count}
      {w.goal !== null && <span className="text-neutral-400"> / {w.goal}</span>}
    </span>
  )

  if (mirror) {
    return (
      <div className="flex flex-col items-center leading-none">
        {w.label && <p className="mb-[1vh] text-[length:min(5vw,7vh)] font-semibold text-neutral-200">{w.label}</p>}
        <p style={{ fontSize: fit('90vw', '24vh') }}>{number}</p>
      </div>
    )
  }

  const commitLabel = () => {
    if (label !== null && label !== w.label) send({ type: 'tally.setLabel', id: w.id, label })
    setLabel(null)
  }
  const commitGoal = (text: string) => {
    const n = Number(text)
    if (text === '' || n === 0) send({ type: 'tally.setGoal', id: w.id, goal: null })
    else if (Number.isInteger(n) && n > 0) send({ type: 'tally.setGoal', id: w.id, goal: n })
  }
  const commitStep = (text: string) => {
    const n = Number(text)
    if (Number.isInteger(n) && n > 0) send({ type: 'tally.setStep', id: w.id, step: n })
  }

  const btn = 'rounded-2xl py-4 text-2xl font-semibold active:scale-95 transition disabled:opacity-30'

  return (
    <div className="flex flex-col items-center gap-4">
      <input
        aria-label="Tally label"
        placeholder="Label…"
        className="w-full rounded-xl bg-transparent px-2 py-1 text-center text-lg font-semibold text-neutral-200 outline-none placeholder:text-neutral-600 focus:bg-neutral-800"
        value={label ?? w.label}
        onFocus={() => setLabel(w.label)}
        onChange={(e) => setLabel(e.target.value)}
        onBlur={commitLabel}
        onKeyDown={enterToBlur}
      />
      <div className="leading-none" style={{ fontSize: fit('min(100vw - 4rem, 24rem)', '6rem') }}>
        {number}
      </div>
      <div className="grid w-full grid-cols-[1fr_2fr] gap-3">
        <button
          className={`${btn} bg-neutral-800 text-white`}
          aria-label={`Subtract ${step}`}
          disabled={w.count === 0}
          onClick={() => send({ type: 'tally.add', id: w.id, by: -step })}
        >
          −{step}
        </button>
        <button
          className={`${btn} bg-emerald-500 text-black`}
          aria-label={`Add ${step}`}
          onClick={() => send({ type: 'tally.add', id: w.id, by: step })}
        >
          +{step}
        </button>
      </div>
      <div className="flex w-full items-center gap-3 text-sm">
        <NumberField label="Step" value={String(step)} onCommit={commitStep} />
        <NumberField label="Out of" value={w.goal === null ? '' : String(w.goal)} placeholder="none" onCommit={commitGoal} />
      </div>
      {confirmingReset ? (
        <div className="flex items-center gap-2 self-end text-sm">
          <span className="text-neutral-400">Reset to 0?</span>
          <button className="rounded-xl bg-neutral-800 px-4 py-2 text-white" onClick={() => setConfirmingReset(false)}>
            Cancel
          </button>
          <button
            className="rounded-xl bg-rose-500 px-4 py-2 font-semibold text-black"
            onClick={() => {
              send({ type: 'tally.set', id: w.id, count: 0 })
              setConfirmingReset(false)
            }}
          >
            Reset
          </button>
        </div>
      ) : (
        <button
          className="self-end rounded-xl bg-neutral-800 px-4 py-2 text-sm text-white disabled:opacity-30"
          disabled={w.count === 0}
          onClick={() => setConfirmingReset(true)}
        >
          Reset to 0
        </button>
      )}
    </div>
  )
}
