import type { HelpOption, OpenHelpRequest } from '@beltwork/contracts'
import { distanceUnits, type Random01 } from '@beltwork/domain'
import type { BotProfileConfig } from '@beltwork/game-config'
import type { BuildStep } from './build.js'
import { reservedUnits } from './needs.js'
import type { GameRules } from './rules.js'
import { permille, unitsOf } from './units.js'
import { freeFreighters, inventoryOf, type GameView } from './view.js'

interface HelpPlan {
  readonly request: OpenHelpRequest
  /** The player who gets the crate. */
  readonly name: string
}

/** Now and then the crate that a player nearby waits for, when the station can spare all of it. */
export function nextHelp(
  view: GameView,
  { play }: GameRules,
  profile: BotProfileConfig,
  step: BuildStep | null,
  random: Random01,
): HelpPlan | null {
  if (freeFreighters(view) === 0) {
    return null
  }
  const held = inventoryOf(view)
  const reserved = reservedUnits(profile, step)
  const room = view.hubs.trade_dock?.cargo_units ?? 0
  const [nearest] = view.map.stations
    .flatMap(({ id, x, y, name, help_request: request }) =>
      request === null ||
      id === view.station.id ||
      request.resources.reduce((sum, line) => sum + line.amount, 0) > room ||
      request.resources.some(
        ({ resource_key, amount }) =>
          unitsOf(held, resource_key) - unitsOf(reserved, resource_key) < amount,
      )
        ? []
        : [{ request, name, distance: distanceUnits(view.station, { x, y }) }],
    )
    .sort((one, other) => one.distance - other.distance)
  return nearest === undefined || random() >= permille(play.help_send_permille) ? null : nearest
}

/** Now and then one of the crates that the station may ask for. */
export function helpToAsk(
  options: readonly HelpOption[],
  { play }: GameRules,
  random: Random01,
): HelpOption | null {
  if (options.length === 0 || random() >= permille(play.help_ask_permille)) {
    return null
  }
  return options[Math.floor(random() * options.length)] ?? null
}
