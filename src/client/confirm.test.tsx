// @vitest-environment happy-dom
import { act, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type Action, newWidget, type TallyWidget } from '../shared/state.ts'
import { WidgetActions } from './widget-actions.tsx'
import { Tally } from './widgets/tally.tsx'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let root: Root
let container: HTMLElement
let sent: Action[]
const send = (a: Action) => void sent.push(a)

beforeEach(() => {
  sent = []
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  // Any native dialog on the control page fails the test.
  vi.stubGlobal(
    'confirm',
    vi.fn(() => {
      throw new Error('native confirm() was called')
    }),
  )
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const render = (node: ReactNode) => act(() => root.render(node))
const find = (name: string) =>
  [...container.querySelectorAll('button')].find((b) => b.textContent === name || b.getAttribute('aria-label') === name)
const has = (name: string) => find(name) !== undefined
const click = (name: string) => {
  const b = find(name)
  if (!b) throw new Error(`no button "${name}" in: ${container.textContent}`)
  act(() => b.click())
}

describe('widget remove', () => {
  const widget = newWidget('timer', 'timer-1')
  const actions = () => render(<WidgetActions widget={widget} first={false} last={false} send={send} />)

  it('asks inside the card before removing', () => {
    actions()
    click('Remove')
    expect(sent).toEqual([])
    expect(container.textContent).toContain('Remove this timer?')
    expect(has('Move up')).toBe(false)
    click('Remove')
    expect(sent).toEqual([{ type: 'widget.remove', id: 'timer-1' }])
    expect(globalThis.confirm).not.toHaveBeenCalled()
  })

  it('keeps the widget on Cancel', () => {
    actions()
    click('Remove')
    click('Cancel')
    expect(sent).toEqual([])
    expect(container.textContent).not.toContain('Remove this timer?')
    expect(has('Move up')).toBe(true)
  })

  it('still moves a widget with the arrows', () => {
    actions()
    click('Move up')
    click('Move down')
    expect(sent).toEqual([
      { type: 'widget.move', id: 'timer-1', by: -1 },
      { type: 'widget.move', id: 'timer-1', by: 1 },
    ])
  })
})

describe('tally reset', () => {
  const tally = { ...(newWidget('tally', 'tally-1') as TallyWidget), count: 5 }
  const view = () => render(<Tally widget={tally} mirror={false} send={send} />)

  it('asks inside the card before resetting to 0', () => {
    view()
    click('Reset to 0')
    expect(sent).toEqual([])
    expect(container.textContent).toContain('Reset to 0?')
    click('Reset')
    expect(sent).toEqual([{ type: 'tally.set', id: 'tally-1', count: 0 }])
    expect(has('Reset to 0')).toBe(true)
  })

  it('keeps the count on Cancel', () => {
    view()
    click('Reset to 0')
    click('Cancel')
    expect(sent).toEqual([])
    expect(has('Reset to 0')).toBe(true)
  })
})
