import { nameColor, type ChatBadge, type ChatMessage } from '../shared/chat.ts'

const BADGE_STYLE: Record<string, { label: string; className: string }> = {
  broadcaster: { label: 'HOST', className: 'bg-rose-600' },
  moderator: { label: 'MOD', className: 'bg-emerald-600' },
  vip: { label: 'VIP', className: 'bg-pink-600' },
  subscriber: { label: 'SUB', className: 'bg-violet-600' },
  founder: { label: 'SUB', className: 'bg-violet-600' },
  partner: { label: '✓', className: 'bg-violet-500' },
  member: { label: 'MEMBER', className: 'bg-emerald-700' },
  staff: { label: 'STAFF', className: 'bg-neutral-600' },
}

function Badge({ badge }: { badge: ChatBadge }) {
  if (badge.url) return <img className="mr-[0.25em] inline-block h-[1.1em] align-[-0.15em]" src={badge.url} alt={badge.title} title={badge.title} />
  const style = BADGE_STYLE[badge.id]
  if (!style) return null
  return (
    <span
      title={badge.title}
      className={`mr-[0.3em] inline-block rounded-[0.25em] px-[0.3em] align-[0.1em] text-[0.62em] font-bold leading-[1.45] tracking-wide text-white [text-shadow:none] ${style.className}`}
    >
      {style.label}
    </span>
  )
}

export function ChatLine({ message: m }: { message: ChatMessage }) {
  const color = nameColor(m.author.color, m.author.name)
  return (
    <li
      data-testid="chat-line"
      className={`chat-line break-words leading-snug ${m.paid ? 'rounded-[0.4em] bg-amber-400/25 px-[0.4em] py-[0.15em] ring-1 ring-amber-300/50' : ''}`}
    >
      {m.author.badges.map((b) => (
        <Badge key={b.id} badge={b} />
      ))}
      <span className="inline-block max-w-[75%] truncate align-bottom font-bold" style={{ color }}>
        {m.author.name}
      </span>
      {m.action ? ' ' : <span className="text-white/70">: </span>}
      {m.paid && <span className="mr-[0.3em] font-bold text-amber-200">{m.paid.label}</span>}
      <span style={m.action ? { color, fontStyle: 'italic' } : undefined} className={m.action ? '' : 'text-white'}>
        {m.parts.map((p, i) =>
          p.type === 'emote' ? (
            <img key={i} className="mx-[0.05em] inline-block h-[1.6em] w-auto align-middle" src={p.url} alt={p.text} title={p.text} />
          ) : (
            <span key={i}>{p.text}</span>
          ),
        )}
      </span>
    </li>
  )
}

/**
 * The recent chat for the OBS page. Newest at the bottom; older lines slide out of the top and fade, so only as many
 * as fit are drawn, whatever the source's height.
 */
export function ChatView({ messages }: { messages: ChatMessage[] }) {
  if (messages.length === 0) return null
  return (
    <section aria-label="Recent chat" className="chat-view flex max-h-[38vh] w-full flex-col justify-end overflow-hidden">
      <ol className="flex flex-col gap-[0.35em] text-[length:max(14px,min(4.6vw,2.4vh))] font-medium">
        {messages.map((m) => (
          <ChatLine key={m.id} message={m} />
        ))}
      </ol>
    </section>
  )
}
