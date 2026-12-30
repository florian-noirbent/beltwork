import { centerOf, shake } from './elementEffects'
import { effectColors, playSparks, playTick, type StagePoint } from './effectsStage'
import { announceMoment, type GameMoment } from './gameMoments'

/** A press older than this did not cause what happens now. */
const PRESS_MEMORY_MS = 5_000

/** As long as the animations of `data-action` in `index.css`. */
const OUTCOME_MS = 700

type Press = {
  /** The control, or `null` for a press on a canvas. */
  control: HTMLElement | null
  at: StagePoint
  pressedAtMs: number
}

let lastPress: Press | null = null

/**
 * Remembers what the player pressed last, so that the answer of the server can show on it without a
 * wire between each button and each request. Returns the function that stops.
 */
export function rememberPresses(): () => void {
  function handleClick(event: MouseEvent) {
    const target = event.target instanceof Element ? event.target : null
    const control = target?.closest<HTMLElement>('button, a, [role="button"]') ?? null
    lastPress = {
      control,
      // The keyboard clicks a control at no place of its own.
      at: control === null ? { x: event.clientX, y: event.clientY } : centerOf(control),
      pressedAtMs: performance.now(),
    }
  }
  // While it captures, so that a control that stops the event is remembered too.
  document.addEventListener('click', handleClick, true)
  return () => {
    document.removeEventListener('click', handleClick, true)
    lastPress = null
  }
}

function recentPress(): Press | null {
  return lastPress !== null && performance.now() - lastPress.pressedAtMs < PRESS_MEMORY_MS
    ? lastPress
    : null
}

/** Where the player pressed a moment ago: what they earn now comes from there. */
export function recentPressPoint(): StagePoint | null {
  return recentPress()?.at ?? null
}

function markControl(control: HTMLElement | null, state: 'pending' | 'done' | 'refused') {
  if (control === null) {
    return
  }
  control.setAttribute('data-action', state)
  if (state !== 'pending') {
    setTimeout(() => {
      if (control.getAttribute('data-action') === state) {
        control.removeAttribute('data-action')
      }
    }, OUTCOME_MS)
  }
}

/**
 * Shows a request on the control that the player pressed for it: a sheen while it runs, then a tick,
 * or a shake when it is refused. The result and the error go through unchanged.
 */
export async function trackAction<Result>(
  request: Promise<Result>,
  moment: GameMoment = 'action.done',
): Promise<Result> {
  const press = recentPress()
  const control = press?.control ?? null
  markControl(control, 'pending')
  try {
    const result = await request
    markControl(control, 'done')
    if (press !== null) {
      playTick(press.at)
      playSparks(press.at, { color: effectColors.mint })
    }
    announceMoment(moment)
    return result
  } catch (error) {
    markControl(control, 'refused')
    if (control !== null) {
      shake(control)
    }
    announceMoment('action.refused')
    throw error
  }
}
