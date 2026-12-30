import { describe, expect, it } from 'vitest'
import { buildObjectivesResponse, FIRST_SESSION_IDS } from '../../test/fixtures/objectiveResponses'
import { reachedMilestone } from './milestones'

function reached(seen: readonly string[], done: readonly string[]) {
  const milestone = reachedMilestone(new Set(seen), buildObjectivesResponse(done))
  return milestone?.kind === 'goals' ? milestone.goals.map(({ id }) => id) : milestone?.kind
}

describe('reachedMilestone', () => {
  it('is nothing when no goal is new', () => {
    expect(reached(['send_rig'], ['send_rig'])).toBeUndefined()
  })

  it('tells the goals reached together as one', () => {
    expect(reached([], ['send_rig', 'build_radiators'])).toEqual(['send_rig', 'build_radiators'])
  })

  it('tells the end of the first session instead of its last goal', () => {
    expect(reached(['send_rig', 'build_radiators'], FIRST_SESSION_IDS)).toBe('session')
  })

  it('keeps quiet about a contract step during the first session', () => {
    expect(reached([], ['build_assembler'])).toBeUndefined()
    expect(reached([], ['send_rig', 'build_assembler'])).toEqual(['send_rig'])
  })

  it('tells the contract steps after the first session, and the last one as the contracts', () => {
    const steps = [...FIRST_SESSION_IDS, 'build_assembler']
    expect(reached(FIRST_SESSION_IDS, steps)).toEqual(['build_assembler'])
    expect(reached(steps, [...steps, 'open_contracts'])).toBe('contracts')
  })

  it('tells only the contracts when they opened together with the end of the first session', () => {
    expect(reached([], [...FIRST_SESSION_IDS, 'open_contracts'])).toBe('contracts')
  })
})
