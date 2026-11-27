import type { KeyboardEvent } from 'react'

/**
 * Leaves the field on Enter, but not when Enter is picking a candidate in an
 * input method (Chinese, Japanese, Korean...). Chrome marks that keydown with
 * `isComposing`; Safari sends it after composition ends but with keyCode 229.
 */
export function enterToBlur(e: KeyboardEvent<HTMLInputElement>): void {
  if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229) return
  e.currentTarget.blur()
}
