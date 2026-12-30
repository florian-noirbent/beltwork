import { centerOf, shake } from './elementEffects'
import { effectColors, playSparks, playTick, type StagePoint } from './effectsStage'
import { announceMoment, type GameMoment } from './gameMoments'

/** A press older than this did not cause what happens now. */
const PRESS_MEMORY_MS = 5_000

/** Gains show once the wallet or the station is loaded again after the action. */
const GAIN_MEMORY_MS = 2_000

/** As long as the animations of `data-action` in `index.css`. */
const OUTCOME_MS = 700

type Press = {
  /** The control, or `null` for a press on a canvas. */
  control: HTMLElement | null
  at: StagePoint
  pressedAtMs: number
}

let lastPress: Press | null = null

let lastAction: { at: StagePoint; untilMs: number } | null = null

/** A press on a control counts for its centre. So does a click of the keyboard, which has no place. */
function pressPoint(
  event: MouseEvent,
  control: Element | null,
  target: Element | null,
): StagePoint {
  const pressed = control ?? (event.detail === 0 ? target : null)
  return pressed === null ? { x: event.clientX, y: event.clientY } : centerOf(pressed)
}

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
      at: pressPoint(event, control, target),
      pressedAtMs: performance.now(),
    }
  }
  // While it captures, so that a control that stops the event is remembered too.
  document.addEventListener('click', handleClick, true)
  return () => {
    document.removeEventListener('click', handleClick, true)
    lastPress = null
    lastAction = null
  }
}

function recentPress(): Press | null {
  return lastPress !== null && performance.now() - lastPress.pressedAtMs < PRESS_MEMORY_MS
    ? lastPress
    : null
}

/**
 * Where the player pressed for the action that runs or ended a moment ago: what the action earns comes
 * from there. A press for something else, such as a link, does not count.
 */
export function recentActionPoint(): StagePoint | null {
  return lastAction !== null && performance.now() < lastAction.untilMs ? lastAction.at : null
}

const outcomeTimers = new WeakMap<HTMLElement, ReturnType<typeof setTimeout>>()

function markControl(control: HTMLElement | null, state: 'pending' | 'done' | 'refused') {
  if (control === null) {
    return
  }
  clearTimeout(outcomeTimers.get(control))
  control.setAttribute('data-action', state)
  if (state !== 'pending') {
    outcomeTimers.set(
      control,
      setTimeout(() => control.removeAttribute('data-action'), OUTCOME_MS),
    )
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
  const action = press && { at: press.at, untilMs: Infinity }
  lastAction = action
  markControl(control, 'pending')

  let result: Result
  try {
    result = await request
  } catch (error) {
    if (lastAction === action) {
      lastAction = null
    }
    markControl(control, 'refused')
    if (control !== null) {
      shake(control)
    }
    announceMoment('action.refused')
    throw error
  }

  if (action !== null) {
    action.untilMs = performance.now() + GAIN_MEMORY_MS
    playTick(action.at)
    playSparks(action.at, { color: effectColors.mint })
  }
  markControl(control, 'done')
  announceMoment(moment)
  return result
}
