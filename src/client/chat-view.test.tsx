import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { ChatMessage } from '../shared/chat.ts'
import { ChatLine, ChatView } from './chat-view.tsx'

const base: ChatMessage = {
  id: 'm1',
  platform: 'fake',
  at: 0,
  author: { id: 'u1', name: '小番茄', color: '#000080', badges: [{ id: 'moderator', title: 'Moderator' }] },
  parts: [
    { type: 'text', text: '加油 ' },
    { type: 'emote', text: 'Kappa', url: 'https://example.test/kappa.png' },
  ],
}

describe('ChatLine', () => {
  it('draws badges, the name in a readable colour, text and emotes', () => {
    const html = renderToStaticMarkup(<ChatLine message={base} />)
    expect(html).toContain('MOD')
    expect(html).toContain('小番茄')
    expect(html).not.toContain('#000080')
    expect(html).toContain('<img')
    expect(html).toContain('alt="Kappa"')
    expect(html).toContain('加油')
  })

  it('shows the paid label and draws /me in the name colour', () => {
    const html = renderToStaticMarkup(<ChatLine message={{ ...base, action: true, paid: { label: '100 bits' } }} />)
    expect(html).toContain('100 bits')
    expect(html).toContain('font-style:italic')
    expect(html).not.toContain(': </span>')
  })
})

describe('ChatView', () => {
  it('draws nothing when there is no chat', () => {
    expect(renderToStaticMarkup(<ChatView messages={[]} />)).toBe('')
  })
})
