import { useState } from 'react'
import type { Action, Widget } from '../shared/state.ts'
import { ConfirmPrompt } from './confirm-prompt.tsx'

const small = 'rounded-lg px-2.5 py-1 text-neutral-400 hover:text-white disabled:opacity-30'

/** The Move up, Move down and Remove row under each widget on the control page. Remove asks first, inside the card. */
export function WidgetActions({
  widget: w,
  first,
  last,
  send,
}: {
  widget: Widget
  first: boolean
  last: boolean
  send: (a: Action) => void
}) {
  const [confirmingRemove, setConfirmingRemove] = useState(false)

  return (
    <div className="mt-3 flex justify-end gap-1 border-t border-white/5 pt-2 text-sm">
      {confirmingRemove ? (
        <ConfirmPrompt
          question={`Remove this ${w.kind}?`}
          confirmLabel="Remove"
          onCancel={() => setConfirmingRemove(false)}
          onConfirm={() => send({ type: 'widget.remove', id: w.id })}
        />
      ) : (
        <>
          <button className={small} aria-label="Move up" disabled={first} onClick={() => send({ type: 'widget.move', id: w.id, by: -1 })}>
            ↑
          </button>
          <button className={small} aria-label="Move down" disabled={last} onClick={() => send({ type: 'widget.move', id: w.id, by: 1 })}>
            ↓
          </button>
          <button className={`${small} hover:text-rose-400`} onClick={() => setConfirmingRemove(true)}>
            Remove
          </button>
        </>
      )}
    </div>
  )
}
