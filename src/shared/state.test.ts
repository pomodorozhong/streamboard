import { describe, expect, it } from 'vitest'
import {
  displayMs,
  formatMs,
  initialState,
  MAX_TALLY,
  type TallyWidget,
  parseAction,
  reduce,
  type State,
  type TimerWidget,
} from './state.ts'

const timer = (s: State) => s.widgets.find((w) => w.kind === 'timer') as TimerWidget
const ID = 'timer-1'

describe('timer', () => {
  it('counts down while running and holds across pause and resume', () => {
    let s = reduce(initialState(), { type: 'timer.setDuration', id: ID, durationMs: 60_000 }, 0)
    s = reduce(s, { type: 'timer.start', id: ID }, 1_000)
    expect(displayMs(timer(s), 11_000)).toBe(50_000)
    s = reduce(s, { type: 'timer.pause', id: ID }, 11_000)
    expect(displayMs(timer(s), 99_000)).toBe(50_000)
    s = reduce(s, { type: 'timer.start', id: ID }, 100_000)
    expect(displayMs(timer(s), 105_000)).toBe(45_000)
  })

  it('stops a countdown at zero', () => {
    let s = reduce(initialState(), { type: 'timer.setDuration', id: ID, durationMs: 10_000 }, 0)
    s = reduce(s, { type: 'timer.start', id: ID }, 0)
    expect(displayMs(timer(s), 60_000)).toBe(0)
    s = reduce(s, { type: 'timer.pause', id: ID }, 60_000)
    expect(timer(s).elapsedMs).toBe(10_000)
  })

  it('starts a finished countdown over', () => {
    let s = reduce(initialState(), { type: 'timer.setDuration', id: ID, durationMs: 10_000 }, 0)
    s = reduce(s, { type: 'timer.start', id: ID }, 0)
    s = reduce(s, { type: 'timer.pause', id: ID }, 20_000)
    s = reduce(s, { type: 'timer.start', id: ID }, 30_000)
    expect(displayMs(timer(s), 31_000)).toBe(9_000)
  })

  it('counts up in stopwatch mode, and switching mode resets', () => {
    let s = reduce(initialState(), { type: 'timer.start', id: ID }, 0)
    s = reduce(s, { type: 'timer.setMode', id: ID, mode: 'stopwatch' }, 5_000)
    expect(timer(s).running).toBe(false)
    expect(displayMs(timer(s), 9_000)).toBe(0)
    s = reduce(s, { type: 'timer.start', id: ID }, 10_000)
    expect(displayMs(timer(s), 15_000)).toBe(5_000)
  })

  it('rejects bad durations', () => {
    const s = initialState()
    expect(reduce(s, { type: 'timer.setDuration', id: ID, durationMs: 0 }, 0)).toBe(s)
    expect(reduce(s, { type: 'timer.setDuration', id: ID, durationMs: NaN }, 0)).toBe(s)
  })
})

describe('widgets', () => {
  it('adds, moves, and removes', () => {
    let s = reduce(initialState(), { type: 'widget.add', kind: 'text', id: 'x' }, 0)
    expect(s.widgets.map((w) => w.id)).toEqual(['timer-1', 'goal-1', 'x'])
    s = reduce(s, { type: 'widget.move', id: 'x', by: -1 }, 0)
    expect(s.widgets.map((w) => w.id)).toEqual(['timer-1', 'x', 'goal-1'])
    s = reduce(s, { type: 'widget.move', id: 'timer-1', by: -1 }, 0)
    expect(s.widgets[0].id).toBe('timer-1')
    s = reduce(s, { type: 'widget.remove', id: 'x' }, 0)
    expect(s.widgets.map((w) => w.id)).toEqual(['timer-1', 'goal-1'])
  })

  it('sets text', () => {
    const s = reduce(initialState(), { type: 'text.set', id: 'goal-1', text: 'Finish chapter 3' }, 0)
    expect(s.widgets[1]).toMatchObject({ text: 'Finish chapter 3' })
  })
})

describe('tally', () => {
  const add = () => reduce(initialState(), { type: 'widget.add', kind: 'tally', id: 't' }, 0)
  const tally = (s: State) => s.widgets.find((w) => w.id === 't') as TallyWidget

  it('counts up and down but never below zero', () => {
    let s = add()
    expect(tally(s)).toMatchObject({ count: 0, goal: null })
    s = reduce(s, { type: 'tally.add', id: 't', by: 1 }, 0)
    s = reduce(s, { type: 'tally.add', id: 't', by: 1 }, 0)
    expect(tally(s).count).toBe(2)
    s = reduce(s, { type: 'tally.add', id: 't', by: -5 }, 0)
    expect(tally(s).count).toBe(0)
    s = reduce(s, { type: 'tally.set', id: 't', count: 2e9 }, 0)
    expect(tally(s).count).toBe(MAX_TALLY)
  })

  it('sets and clears a goal, and rejects bad ones', () => {
    let s = reduce(add(), { type: 'tally.setGoal', id: 't', goal: 10 }, 0)
    expect(tally(s).goal).toBe(10)
    expect(reduce(s, { type: 'tally.setGoal', id: 't', goal: -1 }, 0)).toBe(s)
    expect(reduce(s, { type: 'tally.add', id: 't', by: NaN }, 0)).toBe(s)
    s = reduce(s, { type: 'tally.setGoal', id: 't', goal: null }, 0)
    expect(tally(s).goal).toBeNull()
  })

  it('uses a custom step, and rejects bad ones', () => {
    let s = reduce(add(), { type: 'tally.setStep', id: 't', step: 5 }, 0)
    expect(tally(s).step).toBe(5)
    expect(reduce(s, { type: 'tally.setStep', id: 't', step: 0 }, 0)).toBe(s)
    expect(reduce(s, { type: 'tally.setStep', id: 't', step: NaN }, 0)).toBe(s)
  })

  it('parses tally actions', () => {
    expect(parseAction({ type: 'widget.add', kind: 'tally', id: 'a' })).not.toBeNull()
    expect(parseAction({ type: 'tally.add', id: 'a', by: '1' })).toBeNull()
    expect(parseAction({ type: 'tally.setGoal', id: 'a', goal: null })).not.toBeNull()
  })
})

describe('formatMs', () => {
  it('formats minutes and hours', () => {
    expect(formatMs(25 * 60_000, true)).toBe('25:00')
    expect(formatMs(59_001, true)).toBe('1:00')
    expect(formatMs(59_999, false)).toBe('0:59')
    expect(formatMs(3_725_000, false)).toBe('1:02:05')
  })
})

describe('parseAction', () => {
  it('accepts good actions and rejects bad ones', () => {
    expect(parseAction({ type: 'timer.start', id: 'a' })).not.toBeNull()
    expect(parseAction({ type: 'timer.setMode', id: 'a', mode: 'up' })).toBeNull()
    expect(parseAction({ type: 'nope', id: 'a' })).toBeNull()
    expect(parseAction(null)).toBeNull()
  })
})
