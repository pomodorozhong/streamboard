/** `/?mirror` is the display-only view for OBS. */
export const mirror = new URLSearchParams(window.location.search).has('mirror')

/** `/?mirror&chat=off` leaves recent chat off the OBS page, for a scene that shows only the board. */
export const showChat = new URLSearchParams(window.location.search).get('chat') !== 'off'
