// State shared by the server (which owns it) and every browser (which shows it).
// Timers store when they started and how much time had already passed, never a
// ticking value, so each client works out the display from its own clock.

export type TimerMode = 'countdown' | 'stopwatch'
export type TextSize = 'sm' | 'md' | 'lg'

export type TimerWidget = {
  id: string
  kind: 'timer'
  mode: TimerMode
  durationMs: number
  running: boolean
  startedAt: number | null
  elapsedMs: number
  /** A countdown keeps running past 0 and shows the overtime as negative. Missing in boards saved before it existed. */
  overtime?: boolean
}

export type TextWidget = {
  id: string
  kind: 'text'
  text: string
  size: TextSize
}

/** A counter, such as deaths or wins, with an optional denominator (goal) shown as "count / goal". */
export type TallyWidget = {
  id: string
  kind: 'tally'
  label: string
  count: number
  goal: number | null
  /** How much the + and − buttons change the count. */
  step: number
}

export type Widget = TimerWidget | TextWidget | TallyWidget
export type WidgetKind = Widget['kind']

export const WIDGET_KINDS: readonly WidgetKind[] = ['timer', 'text', 'tally']
export const MAX_TALLY = 999_999

export type State = { widgets: Widget[] }

export type Action =
  | { type: 'timer.start'; id: string }
  | { type: 'timer.pause'; id: string }
  | { type: 'timer.reset'; id: string }
  | { type: 'timer.setDuration'; id: string; durationMs: number }
  | { type: 'timer.setMode'; id: string; mode: TimerMode }
  | { type: 'timer.setOvertime'; id: string; overtime: boolean }
  | { type: 'text.set'; id: string; text: string }
  | { type: 'text.setSize'; id: string; size: TextSize }
  | { type: 'tally.add'; id: string; by: number }
  | { type: 'tally.set'; id: string; count: number }
  | { type: 'tally.setLabel'; id: string; label: string }
  | { type: 'tally.setGoal'; id: string; goal: number | null }
  | { type: 'tally.setStep'; id: string; step: number }
  | { type: 'widget.add'; kind: WidgetKind; id: string }
  | { type: 'widget.remove'; id: string }
  | { type: 'widget.move'; id: string; by: -1 | 1 }

export const MAX_DURATION_MS = 100 * 60 * 60 * 1000

export function newWidget(kind: WidgetKind, id: string): Widget {
  if (kind === 'timer') {
    return {
      id,
      kind: 'timer',
      mode: 'countdown',
      durationMs: 25 * 60 * 1000,
      running: false,
      startedAt: null,
      elapsedMs: 0,
      overtime: false,
    }
  }
  if (kind === 'tally') return { id, kind: 'tally', label: 'Count', count: 0, goal: null, step: 1 }
  return { id, kind: 'text', text: 'Goal: ', size: 'md' }
}

/** Keeps a tally a whole number from 0 to MAX_TALLY. */
function clampTally(n: number): number {
  return Math.min(MAX_TALLY, Math.max(0, Math.round(n)))
}

export function initialState(): State {
  return { widgets: [newWidget('timer', 'timer-1'), newWidget('text', 'goal-1')] }
}

/** Time passed on a timer at `now`, counting the running stretch. */
export function elapsedAt(t: TimerWidget, now: number): number {
  const running = t.running && t.startedAt !== null ? Math.max(0, now - t.startedAt) : 0
  return t.elapsedMs + running
}

/**
 * Milliseconds to show: time passed for a stopwatch, time left for a countdown.
 * A countdown stops at 0, or with overtime on goes negative by the time past 0.
 */
export function displayMs(t: TimerWidget, now: number): number {
  const elapsed = elapsedAt(t, now)
  if (t.mode === 'stopwatch') return elapsed
  const left = t.durationMs - elapsed
  return t.overtime ? left : Math.max(0, left)
}

/** True once a countdown has reached 0, including while it counts overtime. */
export function isFinished(t: TimerWidget, now: number): boolean {
  return t.mode === 'countdown' && elapsedAt(t, now) >= t.durationMs
}

/**
 * Formats as M:SS, or H:MM:SS from one hour up, with a leading "-" below zero.
 * Rounds up so a countdown shows 0:00 only at the end, and -0:01 once a full second past it.
 */
export function formatMs(ms: number, roundUp: boolean): string {
  const signed = roundUp ? Math.ceil(ms / 1000) : Math.floor(ms / 1000)
  if (signed < 0) return `-${formatMs(-signed * 1000, false)}`
  const total = signed
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const ss = String(s).padStart(2, '0')
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`
}

function updateWidget<K extends WidgetKind>(
  state: State,
  id: string,
  kind: K,
  fn: (w: Extract<Widget, { kind: K }>) => Extract<Widget, { kind: K }>,
): State {
  return {
    widgets: state.widgets.map((w) =>
      w.id === id && w.kind === kind ? fn(w as Extract<Widget, { kind: K }>) : w,
    ),
  }
}

/** Freezes a running timer's time into elapsedMs. */
function settle(t: TimerWidget, now: number): TimerWidget {
  return { ...t, running: false, startedAt: null, elapsedMs: elapsedAt(t, now) }
}

export function reduce(state: State, action: Action, now: number): State {
  switch (action.type) {
    case 'timer.start':
      return updateWidget(state, action.id, 'timer', (t) => {
        if (t.running) return t
        // Starting a finished countdown starts it over, unless it counts overtime: then it resumes.
        const base = isFinished(t, now) && !t.overtime ? { ...t, elapsedMs: 0 } : t
        return { ...base, running: true, startedAt: now }
      })
    case 'timer.pause':
      return updateWidget(state, action.id, 'timer', (t) => {
        if (!t.running) return t
        const settled = settle(t, now)
        // A countdown without overtime stopped at 0, so it never holds more than its length.
        return t.mode === 'countdown' && !t.overtime
          ? { ...settled, elapsedMs: Math.min(settled.elapsedMs, t.durationMs) }
          : settled
      })
    case 'timer.reset':
      return updateWidget(state, action.id, 'timer', (t) => ({
        ...t,
        running: false,
        startedAt: null,
        elapsedMs: 0,
      }))
    case 'timer.setDuration': {
      const ms = Math.round(action.durationMs)
      if (!Number.isFinite(ms) || ms <= 0 || ms > MAX_DURATION_MS) return state
      return updateWidget(state, action.id, 'timer', (t) => ({ ...t, durationMs: ms }))
    }
    case 'timer.setOvertime':
      return updateWidget(state, action.id, 'timer', (t) => ({ ...t, overtime: action.overtime }))
    case 'timer.setMode':
      return updateWidget(state, action.id, 'timer', (t) =>
        t.mode === action.mode
          ? t
          : { ...t, mode: action.mode, running: false, startedAt: null, elapsedMs: 0 },
      )
    case 'text.set':
      return updateWidget(state, action.id, 'text', (w) => ({ ...w, text: action.text.slice(0, 500) }))
    case 'text.setSize':
      return updateWidget(state, action.id, 'text', (w) => ({ ...w, size: action.size }))
    case 'tally.add':
      if (!Number.isFinite(action.by)) return state
      return updateWidget(state, action.id, 'tally', (w) => ({ ...w, count: clampTally(w.count + action.by) }))
    case 'tally.set':
      if (!Number.isFinite(action.count)) return state
      return updateWidget(state, action.id, 'tally', (w) => ({ ...w, count: clampTally(action.count) }))
    case 'tally.setLabel':
      return updateWidget(state, action.id, 'tally', (w) => ({ ...w, label: action.label.slice(0, 100) }))
    case 'tally.setGoal': {
      const goal = action.goal === null ? null : Math.round(action.goal)
      if (goal !== null && (!Number.isFinite(goal) || goal <= 0 || goal > MAX_TALLY)) return state
      return updateWidget(state, action.id, 'tally', (w) => ({ ...w, goal }))
    }
    case 'tally.setStep': {
      const step = Math.round(action.step)
      if (!Number.isFinite(step) || step <= 0 || step > MAX_TALLY) return state
      return updateWidget(state, action.id, 'tally', (w) => ({ ...w, step }))
    }
    case 'widget.add':
      if (state.widgets.some((w) => w.id === action.id)) return state
      return { widgets: [...state.widgets, newWidget(action.kind, action.id)] }
    case 'widget.remove':
      return { widgets: state.widgets.filter((w) => w.id !== action.id) }
    case 'widget.move': {
      const i = state.widgets.findIndex((w) => w.id === action.id)
      const j = i + action.by
      if (i < 0 || j < 0 || j >= state.widgets.length) return state
      const widgets = [...state.widgets]
      ;[widgets[i], widgets[j]] = [widgets[j], widgets[i]]
      return { widgets }
    }
  }
}

const ACTION_TYPES = new Set<string>([
  'timer.start', 'timer.pause', 'timer.reset', 'timer.setDuration', 'timer.setMode', 'timer.setOvertime',
  'text.set', 'text.setSize', 'tally.add', 'tally.set', 'tally.setLabel', 'tally.setGoal',
  'tally.setStep', 'widget.add', 'widget.remove', 'widget.move',
])

const isKind = (k: unknown): k is WidgetKind => WIDGET_KINDS.includes(k as WidgetKind)

/** Checks the shape of an action that came over the network. */
export function parseAction(value: unknown): Action | null {
  if (typeof value !== 'object' || value === null) return null
  const a = value as Record<string, unknown>
  if (typeof a.type !== 'string' || !ACTION_TYPES.has(a.type) || typeof a.id !== 'string') return null
  switch (a.type) {
    case 'timer.setDuration':
      return typeof a.durationMs === 'number' ? (a as Action) : null
    case 'timer.setMode':
      return a.mode === 'countdown' || a.mode === 'stopwatch' ? (a as Action) : null
    case 'timer.setOvertime':
      return typeof a.overtime === 'boolean' ? (a as Action) : null
    case 'text.set':
      return typeof a.text === 'string' ? (a as Action) : null
    case 'text.setSize':
      return a.size === 'sm' || a.size === 'md' || a.size === 'lg' ? (a as Action) : null
    case 'tally.add':
      return typeof a.by === 'number' ? (a as Action) : null
    case 'tally.set':
      return typeof a.count === 'number' ? (a as Action) : null
    case 'tally.setLabel':
      return typeof a.label === 'string' ? (a as Action) : null
    case 'tally.setGoal':
      return a.goal === null || typeof a.goal === 'number' ? (a as Action) : null
    case 'tally.setStep':
      return typeof a.step === 'number' ? (a as Action) : null
    case 'widget.add':
      return isKind(a.kind) ? (a as Action) : null
    case 'widget.move':
      return a.by === 1 || a.by === -1 ? (a as Action) : null
    default:
      return a as Action
  }
}

/** Accepts a saved state file only if it has the expected shape. */
export function isState(value: unknown): value is State {
  if (typeof value !== 'object' || value === null) return false
  const widgets = (value as { widgets?: unknown }).widgets
  return (
    Array.isArray(widgets) &&
    widgets.every(
      (w) =>
        typeof w === 'object' && w !== null && typeof w.id === 'string' &&
        isKind(w.kind),
    )
  )
}
