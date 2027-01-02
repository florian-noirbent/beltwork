import { plural, t } from '@lingui/core/macro'
import type { JournalEvent, JournalEventType } from '@beltwork/contracts'
import { z } from 'zod'
import { formatPercent, numberFormat } from '../../i18n/format'
import { gameText } from '../../i18n/gameText'
import { pageLanguage } from '../../i18n/pageLanguage'
import { isJournalEventType } from './journalEventTypes'

/**
 * The text of a journal entry in the language of the page, from its metadata. `null` for metadata
 * that lacks something, such as that of an old entry: the English text of the API then stands in.
 */
type JournalTextWriter = (metadata: JournalEvent['metadata']) => string | null

function writer<Shape extends z.ZodType>(
  schema: Shape,
  write: (metadata: z.infer<Shape>) => string,
): JournalTextWriter {
  return (metadata) => {
    const parsed = schema.safeParse(metadata)
    return parsed.success ? write(parsed.data) : null
  }
}

/** The name of something of the game catalog, which the API adds in English. */
const nameSchema = z.string().transform(gameText)

const goodsSchema = z.array(z.object({ resource_name: nameSchema, amount: z.number() }))

/** `Metals x40, Water Ice x12`, sorted by name. */
function goodsText(goods: z.infer<typeof goodsSchema>): string {
  const units = numberFormat()
  return goods
    .filter(({ amount }) => amount > 0)
    .sort((a, b) => a.resource_name.localeCompare(b.resource_name, pageLanguage()))
    .map(({ resource_name: name, amount }) => `${name} x${units.format(amount)}`)
    .join(', ')
}

const creditsText = (credits: number) => plural(credits, { one: '# credit', other: '# credits' })

const MINING_ARRIVALS = {
  started_mining: t`Mining rig arrived at destination`,
  occupied_destination: t`Mining rig turned back: another rig was already mining the asteroid. It comes home empty.`,
  depleted_destination: t`Mining rig arrived at a depleted destination!`,
}

const DROPPED_TRIPS = {
  asteroid_exhausted: t`A queued mining trip was dropped: the asteroid has no units left.`,
  asteroid_has_rig: t`A queued mining trip was dropped: another of your rigs is on the asteroid.`,
  asteroid_not_found: t`A queued mining trip was dropped: the asteroid no longer exists.`,
  scan_required: t`A queued mining trip was dropped: the asteroid is not scanned.`,
  storage_full: t`A queued mining trip was dropped: the storage is over its capacity.`,
  insufficient_power: t`A queued mining trip was dropped: the station lacks the power to launch a rig.`,
  no_available_mining_rig: t`A queued mining trip was dropped: no rig is free.`,
}

const SLOWDOWN_REASONS = {
  low_power: t`low power`,
  too_hot: t`too hot`,
  no_water: t`life support has no water`,
}

const BLOCKED_REASONS = {
  missing_inputs: t`missing inputs`,
  storage_full: t`storage is full`,
}

/** The key of a table of texts, parsed to its text. */
function oneOf<Key extends string>(texts: Readonly<Record<Key, string>>) {
  return z.enum(Object.keys(texts) as [Key, ...Key[]]).transform((key) => texts[key])
}

/** A condition that ended has the type of its warning, and `condition` in its metadata. */
function conditionWriter(cleared: JournalTextWriter, warning: JournalTextWriter) {
  return (metadata: JournalEvent['metadata']) =>
    'condition' in metadata ? cleared(metadata) : warning(metadata)
}

const occurrencesSchema = z.object({ occurrences: z.number() })

/** A condition that came back while it was held open says how often. */
function sentences(first: string, second: string | null): string {
  return second === null ? first : `${first} ${second}`
}

const jobSchema = z.object({ building_name: nameSchema, blueprint_name: nameSchema })

const TEXT_WRITERS: Readonly<Record<JournalEventType, JournalTextWriter>> = {
  'station.building.construction.completed.v1': writer(
    z.object({ building_name: nameSchema }),
    ({ building_name: building }) => t`${building} construction completed!`,
  ),
  'station.building.upgrade.finalize.v1': writer(
    z.object({ building_name: nameSchema, level: z.number() }),
    ({ building_name: building, level }) => t`${building} upgraded to level ${level}!`,
  ),
  'station.mining.rig.arrived.v1': writer(
    z.object({ outcome: oneOf(MINING_ARRIVALS) }),
    ({ outcome }) => outcome,
  ),
  'station.mining.rig.returned.v1': writer(
    z.object({ return_reason: z.string().nullable(), resources: goodsSchema }),
    ({ return_reason: reason, resources }) => {
      const goods = goodsText(resources)
      switch (reason) {
        case 'asteroid_depleted':
          return t`Mining rig returned after depleting the asteroid with ${goods}!`
        case 'cargo_full':
          return t`Mining rig returned with full cargo: ${goods}!`
        default:
          return t`Mining rig returned with ${goods}!`
      }
    },
  ),
  'station.mining.trip.dropped.v1': writer(
    z.object({ reason: oneOf(DROPPED_TRIPS) }),
    ({ reason }) => reason,
  ),
  'station.trade.trip.committed.v1': writer(
    z.object({
      hub_name: nameSchema,
      lines: z.array(z.object({ side: z.string(), resource_name: nameSchema, amount: z.number() })),
    }),
    ({ hub_name: hub, lines }) => {
      const sold = goodsText(lines.filter(({ side }) => side === 'sale'))
      const bought = goodsText(lines.filter(({ side }) => side === 'purchase'))
      if (bought === '') {
        return t`Freighter left for ${hub}: selling ${sold}.`
      }
      return sold === ''
        ? t`Freighter left for ${hub}: buying ${bought}.`
        : t`Freighter left for ${hub}: selling ${sold}, buying ${bought}.`
    },
  ),
  'station.trade.trip.arrived.v1': writer(
    z.object({ hub_name: nameSchema, released_credits: z.number() }),
    ({ hub_name: hub, released_credits: credits }) =>
      credits > 0
        ? t`Freighter reached ${hub}: ${creditsText(credits)} moved to the wallet.`
        : t`Freighter reached ${hub}.`,
  ),
  'station.trade.trip.returned.v1': writer(
    z.object({ hub_name: nameSchema, resources: goodsSchema }),
    ({ hub_name: hub, resources }) => {
      const goods = goodsText(resources)
      return goods === ''
        ? t`Freighter returned from ${hub}.`
        : t`Freighter returned from ${hub} with ${goods}.`
    },
  ),
  'station.contract.delivery.committed.v1': writer(
    z.object({ lines: goodsSchema, reward_credits: z.number() }),
    ({ lines, reward_credits: credits }) =>
      t`Freighter left for the Aldrin Cycler: delivering ${goodsText(lines)} for ${creditsText(credits)}.`,
  ),
  'station.contract.reward.received.v1': writer(
    z.object({ reward_credits: z.number() }),
    ({ reward_credits: credits }) =>
      t`Freighter met the Aldrin Cycler: ${creditsText(credits)} of contract rewards moved to the wallet.`,
  ),
  'station.contract.delivery.returned.v1': () => t`Freighter returned from the Aldrin Cycler.`,
  'station.help.sent.v1': writer(
    z.object({ receiver_name: z.string(), resources: goodsSchema, reputation: z.number() }),
    ({ receiver_name: receiver, resources, reputation }) =>
      t`Freighter left with a help crate for ${receiver}: ${goodsText(resources)}. Belt reputation +${numberFormat().format(reputation)}.`,
  ),
  'station.help.answered.v1': writer(
    z.object({ sender_name: z.string(), resources: goodsSchema }),
    ({ sender_name: sender, resources }) =>
      t`${sender} sends your help crate: ${goodsText(resources)}.`,
  ),
  'station.help.returned.v1': () => t`Freighter returned from delivering a help crate.`,
  'station.help.received.v1': writer(
    z.object({ sender_name: z.string().nullable(), resources: goodsSchema }),
    ({ sender_name: sender, resources }) =>
      sender === null
        ? t`Help crate arrived: ${goodsText(resources)}.`
        : t`Help crate from ${sender} arrived: ${goodsText(resources)}.`,
  ),
  'station.inventory.discarded.v1': writer(
    z.object({ resource_name: nameSchema, amount: z.number() }),
    (goods) => t`Discarded ${goodsText([goods])}.`,
  ),
  'station.factory.first_cycle.finished.v1': writer(
    jobSchema,
    ({ building_name: building, blueprint_name: blueprint }) =>
      t`${building} finished its first cycle of ${blueprint}.`,
  ),
  'station.factory.batch.finished.v1': writer(
    jobSchema.extend({ cycles_completed: z.number() }),
    ({ building_name: building, blueprint_name: blueprint, cycles_completed: cycles }) =>
      t`${building} finished its batch of ${blueprint}: ${plural(cycles, { one: '# cycle', other: '# cycles' })}.`,
  ),
  'station.factory.blocked.v1': conditionWriter(
    writer(
      jobSchema.extend({
        reason: oneOf(BLOCKED_REASONS),
        occurrences: z.number(),
        hold_minutes: z.number(),
      }),
      ({ building_name: building, blueprint_name: blueprint, reason, ...rest }) =>
        t`${building} stopped ${blueprint} ${plural(rest.occurrences, { one: '# time', other: '# times' })} for ${reason}; the last wait ended ${plural(rest.hold_minutes, { one: '# minute', other: '# minutes' })} ago.`,
    ),
    writer(
      jobSchema.extend({ reason: oneOf(BLOCKED_REASONS) }),
      ({ building_name: building, blueprint_name: blueprint, reason }) =>
        t`${building} stopped ${blueprint}: ${reason}.`,
    ),
  ),
  'station.constraint.slowdown.v1': conditionWriter(
    writer(occurrencesSchema, ({ occurrences }) =>
      sentences(
        t`Factories are no longer slowed down.`,
        occurrences > 1
          ? t`It slowed down ${plural(occurrences, { one: '# time', other: '# times' })} since the first warning.`
          : null,
      ),
    ),
    writer(
      z.object({ reason: oneOf(SLOWDOWN_REASONS), station_permille: z.number() }),
      ({ reason, station_permille: permille }) =>
        t`Factories slowed to ${formatPercent(permille / 1000, 1)} speed: ${reason}.`,
    ),
  ),
  'station.constraint.over_capacity.v1': conditionWriter(
    writer(occurrencesSchema, ({ occurrences }) =>
      sentences(
        t`Storage is back within capacity.`,
        occurrences > 1
          ? t`It went over ${plural(occurrences, { one: '# time', other: '# times' })} since the first warning.`
          : null,
      ),
    ),
    () => t`Storage is over capacity: factories and mining launches wait until there is room.`,
  ),
  'station.constraint.supply.v1': conditionWriter(
    writer(
      occurrencesSchema.extend({ resource_name: nameSchema }),
      ({ resource_name: resource, occurrences }) =>
        sentences(
          t`The station has ${resource} again.`,
          occurrences > 1
            ? t`It ran out ${plural(occurrences, { one: '# time', other: '# times' })} since the first warning.`
            : null,
        ),
    ),
    writer(
      z.object({ resource_name: nameSchema }),
      ({ resource_name: resource }) => t`The station ran out of ${resource}.`,
    ),
  ),
  'shop.purchase.received.v1': writer(
    z.object({ deal_name: nameSchema }),
    ({ deal_name: deal }) => t`${deal} received. Thank you for supporting the game.`,
  ),
  'shop.gift.received.v1': writer(
    z.object({ credits: z.number(), resources: goodsSchema }),
    ({ credits, resources }) =>
      credits > 0
        ? t`Daily gift received: ${creditsText(credits)}.`
        : t`Daily gift received: ${goodsText(resources)}.`,
  ),
  'station.vip.started.v1': () => t`VIP started. Thank you for supporting the game.`,
  'station.vip.ended.v1': () => t`Your VIP time is over.`,
  'station.drift.arrived.v1': () => t`The station arrived at the end of its course and parked.`,
  'station.relocated.v1': writer(
    z.object({ distance: z.number() }),
    ({ distance }) =>
      t`The station moved ${plural(distance, { one: '# unit', other: '# units' })} during your long absence: its old place was no longer available.`,
  ),
}

export function journalText({
  event_type: eventType,
  metadata,
  description,
}: Pick<JournalEvent, 'event_type' | 'metadata' | 'description'>): string {
  return (isJournalEventType(eventType) ? TEXT_WRITERS[eventType](metadata) : null) ?? description
}
