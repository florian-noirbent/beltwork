import { describe, expect, it } from 'vitest'
import { testGameCatalog } from '../test/testGameConfig.js'
import { nameJournalMetadata } from './journal-metadata-names.js'

describe('nameJournalMetadata', () => {
  it('adds the name next to each id, at any depth', () => {
    expect(
      nameJournalMetadata(
        {
          building_type: 'refinery',
          hub_id: 'ares_depot',
          level: 2,
          resources: [{ resource_key: 'metals', amount: 40 }],
        },
        testGameCatalog,
      ),
    ).toEqual({
      building_type: 'refinery',
      building_name: 'Refinery',
      hub_id: 'ares_depot',
      hub_name: 'Ares Freight Depot',
      level: 2,
      resources: [{ resource_key: 'metals', resource_name: 'Metals', amount: 40 }],
    })
  })

  it('adds no name for something that left the game', () => {
    expect(nameJournalMetadata({ deal_id: 'old_pack' }, testGameCatalog)).toEqual({
      deal_id: 'old_pack',
    })
  })

  it.each([null, undefined, 'text', [1]])('has nothing for the metadata %j', (metadata) => {
    expect(nameJournalMetadata(metadata, testGameCatalog)).toEqual({})
  })
})
