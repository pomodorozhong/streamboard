import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { initialState, isState, reduce, type Action, type State } from '../shared/state.ts'

/** Holds the board state in memory and keeps a JSON copy on disk. */
export class Store {
  private state: State = initialState()
  private listeners = new Set<(s: State) => void>()
  private saving: Promise<void> = Promise.resolve()
  private readonly file: string

  constructor(file: string) {
    this.file = file
  }

  async load(): Promise<void> {
    try {
      const parsed: unknown = JSON.parse(await readFile(this.file, 'utf8'))
      if (isState(parsed)) this.state = parsed
      else console.warn(`Ignoring ${this.file}: unexpected shape`)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') console.warn(`Could not read ${this.file}:`, err)
    }
  }

  get(): State {
    return this.state
  }

  apply(action: Action): State {
    const next = reduce(this.state, action, Date.now())
    if (next !== this.state) {
      this.state = next
      this.save()
      for (const fn of this.listeners) fn(next)
    }
    return next
  }

  subscribe(fn: (s: State) => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  /** Writes saves one after another, each to a temp file then renamed, so the file is never half written. */
  private save(): void {
    const snapshot = JSON.stringify(this.state, null, 2)
    this.saving = this.saving
      .then(async () => {
        await mkdir(dirname(this.file), { recursive: true })
        const tmp = `${this.file}.tmp`
        await writeFile(tmp, snapshot)
        await rename(tmp, this.file)
      })
      .catch((err) => console.error('Could not save state:', err))
  }
}
