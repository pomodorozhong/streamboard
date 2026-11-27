import { useState } from 'react'
import { enterToBlur } from '../enter-to-blur.ts'
import type { Action, TextSize, TextWidget } from '../../shared/state.ts'

type Props = {
  widget: TextWidget
  mirror: boolean
  send: (a: Action) => void
}

const MIRROR_SIZE: Record<TextSize, string> = {
  sm: 'text-[length:min(5vw,7vh)]',
  md: 'text-[length:min(7vw,10vh)]',
  lg: 'text-[length:min(10vw,14vh)]',
}
const CONTROL_SIZE: Record<TextSize, string> = {
  sm: 'text-lg',
  md: 'text-2xl',
  lg: 'text-4xl',
}

export function GoalLine({ widget: w, mirror, send }: Props) {
  const [draft, setDraft] = useState<string | null>(null)

  if (mirror) {
    return (
      <p className={`text-center font-semibold leading-tight text-white text-balance ${MIRROR_SIZE[w.size]}`}>
        {w.text}
      </p>
    )
  }

  const commit = () => {
    if (draft !== null && draft !== w.text) send({ type: 'text.set', id: w.id, text: draft })
    setDraft(null)
  }

  return (
    <div className="flex flex-col gap-3">
      <input
        aria-label="Text line"
        placeholder="Type a line…"
        className={`w-full rounded-xl bg-transparent px-2 py-2 text-center font-semibold text-white outline-none placeholder:text-neutral-600 focus:bg-neutral-800 ${CONTROL_SIZE[w.size]}`}
        value={draft ?? w.text}
        onFocus={() => setDraft(w.text)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={enterToBlur}
      />
      <div className="flex justify-center">
        <div className="flex rounded-xl bg-neutral-800 p-1 text-sm">
          {(['sm', 'md', 'lg'] as const).map((size) => (
            <button
              key={size}
              className={`rounded-lg px-3 py-1.5 uppercase ${w.size === size ? 'bg-neutral-600 text-white' : 'text-neutral-400'}`}
              onClick={() => send({ type: 'text.setSize', id: w.id, size })}
            >
              {size}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
