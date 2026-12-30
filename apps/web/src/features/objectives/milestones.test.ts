import { describe, expect, it } from 'vitest'
import { buildObjectivesResponse, FIRST_SESSION_IDS } from '../../test/fixtures/objectiveResponses'
import { reachedMilestones } from './milestones'

const reached = (seen: readonly string[], done: readonly string[]) =>
  reachedMilestones(new Set(seen), buildObjectivesResponse(done)).map((milestone) =>
    milestone.kind === 'goals' ? milestone.goals.map(({ id }) => id) : milestone.kind,
  )

describe('reachedMilestones', () => {
  it('is nothing when no goal is new', () => {
    expect(reached(['send_rig'], ['send_rig'])).toEqual([])
  })

  it('tells the goals reached together as one', () => {
    expect(reached([], ['send_rig', 'build_radiators'])).toEqual([['send_rig', 'build_radiators']])
  })

  it('tells the end of the first session instead of its last goal', () => {
    expect(reached(['send_rig', 'build_radiators'], FIRST_SESSION_IDS)).toEqual(['session'])
  })

  it('keeps quiet about a contract step during the first session', () => {
    expect(reached([], ['build_assembler'])).toEqual([])
    expect(reached([], ['send_rig', 'build_assembler'])).toEqual([['send_rig']])
  })

  it('tells the contract steps after the first session, and the last one as the contracts', () => {
    const steps = [...FIRST_SESSION_IDS, 'build_assembler']
    expect(reached(FIRST_SESSION_IDS, steps)).toEqual([['build_assembler']])
    expect(reached(steps, [...steps, 'open_contracts'])).toEqual(['contracts'])
  })
})
