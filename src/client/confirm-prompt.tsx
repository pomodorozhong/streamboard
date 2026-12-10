/**
 * An inline "Are you sure?" line with Cancel and a red confirm button, shown in
 * place of a destructive button instead of the browser's native `confirm()`.
 */
export function ConfirmPrompt({
  question,
  confirmLabel,
  onCancel,
  onConfirm,
  className = '',
}: {
  question: string
  confirmLabel: string
  onCancel: () => void
  onConfirm: () => void
  className?: string
}) {
  return (
    <div className={`flex items-center gap-2 text-sm ${className}`}>
      <span className="text-neutral-400">{question}</span>
      <button className="rounded-xl bg-neutral-800 px-4 py-2 text-white" onClick={onCancel}>
        Cancel
      </button>
      <button className="rounded-xl bg-rose-500 px-4 py-2 font-semibold text-black" onClick={onConfirm}>
        {confirmLabel}
      </button>
    </div>
  )
}
