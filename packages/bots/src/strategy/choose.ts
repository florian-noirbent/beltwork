import { journalRoutes, type JournalEvent } from '@beltwork/contracts'
import type { BotStrategy } from '@beltwork/game-config'
import { isSuccess, type GameView } from '../game/view.js'
import type { AskModel } from '../play/askModel.js'
import type { PlayContext } from '../play/act.js'
import { messageOf } from '../play/actions.js'
import { strategyPrompt, strategySystemPrompt } from '../prompts/strategyPrompt.js'
import { parseStoredStrategy, parseStrategyAnswer } from './parse.js'
import { providerJsonSchema, strategyAnswerSchema } from './schema.js'

/** How often the model is asked for the strategy of a session when its answer is of no use. */
const STRATEGY_ATTEMPTS = 2

/** Where the strategy of a session comes from. */
export type StrategySource = 'model' | 'stored' | 'default'

/** The strategy of a session, and the memory after choosing it. */
export interface ChosenStrategy {
  readonly strategy: BotStrategy
  readonly source: StrategySource
  readonly memory: string
}

/**
 * Chooses the strategy of a session: the last valid one the bot stored, or the default of its
 * archetype for a new bot, with the changes that the model answers. Without a valid answer it stays
 * as it is. Without a model the bot plays the default.
 */
export async function chooseStrategy(input: {
  readonly context: Omit<PlayContext, 'strategy'>
  readonly ask: AskModel | null
  readonly view: GameView | null
  readonly stored: unknown
  readonly memory: string
  readonly endsAt: number
}): Promise<ChosenStrategy> {
  const { context, ask, view, memory, endsAt } = input
  const { rules, profile, fallback, actions } = context
  const { catalog } = rules
  const previous = parseStoredStrategy(input.stored, catalog)
  const current = previous ?? fallback
  let chosen: ChosenStrategy =
    ask === null || previous === null
      ? { strategy: fallback, source: 'default', memory }
      : { strategy: previous, source: 'stored', memory }
  if (ask !== null && view !== null) {
    const { memory_max_chars: maxChars } = catalog.config.bots.ai
    const answer = await ask({
      purpose: 'strategy',
      system: strategySystemPrompt(catalog),
      prompt: strategyPrompt({
        rules,
        profile,
        view,
        journal: await readJournal(context),
        memory,
        defaultPlan: fallback,
        previous,
        endsAt,
      }),
      schema: providerJsonSchema(strategyAnswerSchema(catalog)),
      memory,
      attempts: STRATEGY_ATTEMPTS,
      parse: (text) => parseStrategyAnswer(text, catalog, maxChars, current),
      memoryAfter: (parsed) => parsed.memory ?? memory,
    })
    if (answer !== null) {
      const { parsed, memory: updated } = answer
      chosen = { strategy: parsed.strategy, source: 'model', memory: updated }
    }
  }
  await actions.record(
    {
      kind: 'strategy',
      reason: REASONS[chosen.source],
      detail: { source: chosen.source, strategy: chosen.strategy },
    },
    'ok',
    null,
  )
  return chosen
}

const REASONS: Readonly<Record<StrategySource, string>> = {
  model: 'the strategy model answered',
  stored: 'no valid answer: plays its last strategy',
  default: 'plays the default strategy of its archetype',
}

/** The journal entry of a rig that reached its asteroid. */
const RIG_ARRIVED_EVENT_TYPE = 'station.mining.rig.arrived.v1'

/** An arrival that went well tells a strategy nothing, and there is one for every trip. */
function isWorthReading(event: JournalEvent): boolean {
  return event.event_type !== RIG_ARRIVED_EVENT_TYPE || event.importance === 'warning'
}

/** The latest journal entries, the newest first. A failure leaves the prompt without them. */
async function readJournal({
  api,
  rules,
  actions,
}: Omit<PlayContext, 'strategy'>): Promise<JournalEvent[]> {
  const wanted = rules.catalog.config.bots.ai.journal_entries
  const events: JournalEvent[] = []
  let cursor: string | undefined
  try {
    do {
      const reply = await api.request(journalRoutes.listEvents, {
        query: cursor === undefined ? {} : { cursor },
      })
      if (!isSuccess(reply)) {
        break
      }
      events.push(...reply.body.events.filter(isWorthReading))
      cursor = reply.body.next_cursor ?? undefined
    } while (cursor !== undefined && events.length < wanted)
  } catch (error) {
    await actions.record(
      { kind: 'read', reason: 'reads its journal', detail: { error: messageOf(error) } },
      'error',
      null,
    )
  }
  return events.slice(0, wanted)
}
