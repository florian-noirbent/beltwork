import { JOURNAL_EVENT_TYPES, type JournalEvent } from '@beltwork/contracts'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Language } from '@beltwork/contracts'

/** The texts are read when the modules load. */
async function loadJournalText(language: Language) {
  vi.resetModules()
  const { activateLanguage } = await import('../../i18n/pageLanguage')
  await activateLanguage(language)
  const { journalText } = await import('./journalText')
  return (event_type: string, metadata: JournalEvent['metadata']) =>
    journalText({ event_type, metadata, description: 'from the API' }).replace(
      /[\u00a0\u202f]/g,
      ' ',
    )
}

const goods = [
  { resource_name: 'Water Ice', amount: 1200 },
  { resource_name: 'Metals', amount: 40 },
]
const job = { building_name: 'Refinery', blueprint_name: 'Metal Plating' }

/** One entry per text, in the words of the API. */
const ENTRIES: readonly [type: string, metadata: JournalEvent['metadata'], english: string][] = [
  ['station.building.construction.completed.v1', job, 'Refinery construction completed!'],
  ['station.building.upgrade.finalize.v1', { ...job, level: 3 }, 'Refinery upgraded to level 3!'],
  [
    'station.mining.rig.arrived.v1',
    { outcome: 'started_mining' },
    'Mining rig arrived at destination',
  ],
  [
    'station.mining.rig.returned.v1',
    { return_reason: 'cargo_full', resources: goods },
    'Mining rig returned with full cargo: Metals x40, Water Ice x1,200!',
  ],
  [
    'station.mining.rig.returned.v1',
    { return_reason: null, resources: goods },
    'Mining rig returned with Metals x40, Water Ice x1,200!',
  ],
  [
    'station.mining.trip.dropped.v1',
    { reason: 'storage_full' },
    'A queued mining trip was dropped: the storage is over its capacity.',
  ],
  [
    'station.trade.trip.committed.v1',
    {
      hub_name: 'Ares Freight Depot',
      lines: [
        { side: 'sale', resource_name: 'Metals', amount: 40 },
        { side: 'purchase', resource_name: 'Water', amount: 5 },
      ],
    },
    'Freighter left for Ares Freight Depot: selling Metals x40, buying Water x5.',
  ],
  [
    'station.trade.trip.arrived.v1',
    { hub_name: 'Ares Freight Depot', released_credits: 900 },
    'Freighter reached Ares Freight Depot: 900 credits moved to the wallet.',
  ],
  [
    'station.trade.trip.returned.v1',
    { hub_name: 'Ares Freight Depot', resources: [] },
    'Freighter returned from Ares Freight Depot.',
  ],
  [
    'station.contract.delivery.committed.v1',
    { lines: goods, reward_credits: 1 },
    'Freighter left for the Aldrin Cycler: delivering Metals x40, Water Ice x1,200 for 1 credit.',
  ],
  [
    'station.contract.reward.received.v1',
    { reward_credits: 200 },
    'Freighter met the Aldrin Cycler: 200 credits of contract rewards moved to the wallet.',
  ],
  ['station.contract.delivery.returned.v1', {}, 'Freighter returned from the Aldrin Cycler.'],
  [
    'station.help.sent.v1',
    { receiver_name: 'Ada', resources: goods, reputation: 12 },
    'Freighter left with a help crate for Ada: Metals x40, Water Ice x1,200. Belt reputation +12.',
  ],
  [
    'station.help.answered.v1',
    { sender_name: 'Ada', resources: goods },
    'Ada sends your help crate: Metals x40, Water Ice x1,200.',
  ],
  ['station.help.returned.v1', {}, 'Freighter returned from delivering a help crate.'],
  [
    'station.help.received.v1',
    { sender_name: null, resources: goods },
    'Help crate arrived: Metals x40, Water Ice x1,200.',
  ],
  [
    'station.inventory.discarded.v1',
    { resource_name: 'Metals', amount: 3 },
    'Discarded Metals x3.',
  ],
  [
    'station.factory.first_cycle.finished.v1',
    job,
    'Refinery finished its first cycle of Metal Plating.',
  ],
  [
    'station.factory.batch.finished.v1',
    { ...job, cycles_completed: 1 },
    'Refinery finished its batch of Metal Plating: 1 cycle.',
  ],
  [
    'station.factory.blocked.v1',
    { ...job, reason: 'missing_inputs' },
    'Refinery stopped Metal Plating: missing inputs.',
  ],
  [
    'station.factory.blocked.v1',
    { ...job, reason: 'storage_full', condition: 'blocked', occurrences: 3, hold_minutes: 30 },
    'Refinery stopped Metal Plating 3 times for storage is full; the last wait ended 30 minutes ago.',
  ],
  [
    'station.constraint.slowdown.v1',
    { reason: 'too_hot', station_permille: 456 },
    'Factories slowed to 45.6% speed: too hot.',
  ],
  [
    'station.constraint.slowdown.v1',
    { condition: 'slowdown', occurrences: 2 },
    'Factories are no longer slowed down. It slowed down 2 times since the first warning.',
  ],
  [
    'station.constraint.over_capacity.v1',
    {},
    'Storage is over capacity: factories and mining launches wait until there is room.',
  ],
  ['station.constraint.supply.v1', { resource_name: 'Water' }, 'The station ran out of Water.'],
  [
    'shop.purchase.received.v1',
    { deal_name: 'Starter Pack' },
    'Starter Pack received. Thank you for supporting the game.',
  ],
  ['shop.gift.received.v1', { credits: 50, resources: [] }, 'Daily gift received: 50 credits.'],
  ['station.vip.started.v1', {}, 'VIP started. Thank you for supporting the game.'],
  ['station.vip.ended.v1', {}, 'Your VIP time is over.'],
  ['station.drift.arrived.v1', {}, 'The station arrived at the end of its course and parked.'],
  [
    'station.relocated.v1',
    { distance: 120 },
    'The station moved 120 units during your long absence: its old place was no longer available.',
  ],
]

describe('journalText', () => {
  beforeEach(() => localStorage.clear())

  it('writes every entry in the words of the API in English', async () => {
    const write = await loadJournalText('en')

    expect(ENTRIES.map(([type, metadata]) => write(type, metadata))).toEqual(
      ENTRIES.map(([, , english]) => english),
    )
    expect(new Set(ENTRIES.map(([type]) => type))).toEqual(new Set(JOURNAL_EVENT_TYPES))
  })

  it('writes every entry in French, with the French names of the game', async () => {
    const write = await loadJournalText('fr')

    for (const [type, metadata, english] of ENTRIES) {
      expect(write(type, metadata), type).not.toBe('from the API')
      expect(write(type, metadata), type).not.toBe(english)
    }
    expect(write('station.factory.batch.finished.v1', { ...job, cycles_completed: 2 })).toBe(
      'Raffinerie : lot terminé (Laminage de plaques), 2 cycles.',
    )
  })

  it('keeps the text of the API for an entry it does not know or that lacks something', async () => {
    const write = await loadJournalText('fr')

    expect(write('station.unknown.v1', {})).toBe('from the API')
    expect(write('station.building.construction.completed.v1', {})).toBe('from the API')
  })
})
