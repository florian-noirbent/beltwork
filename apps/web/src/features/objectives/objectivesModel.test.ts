import { describe, expect, it } from 'vitest'
import { buildObjectivesResponse, FIRST_SESSION_IDS } from '../../test/fixtures/objectiveResponses'
import { currentGuide, isObjectiveDone, summarizeObjectives } from './objectivesModel'

describe('summarizeObjectives', () => {
  it('suggests the first objective when none is done', () => {
    const { objectives } = buildObjectivesResponse()
    expect(summarizeObjectives(objectives)).toEqual({
      objectives,
      doneCount: 0,
      next: objectives[0],
    })
  })

  it('counts an objective done out of order, and suggests the first that is not done', () => {
    const { objectives } = buildObjectivesResponse(['build_radiators'])
    const summary = summarizeObjectives(objectives)
    expect(summary.doneCount).toBe(1)
    expect(summary.next?.id).toBe('send_rig')
  })

  it('suggests nothing once every objective is done', () => {
    const summary = summarizeObjectives(
      buildObjectivesResponse(['send_rig', 'build_radiators', 'first_sale']).objectives,
    )
    expect(summary.doneCount).toBe(3)
    expect(summary.next).toBeNull()
  })
})

describe('isObjectiveDone', () => {
  it('reads the completion instant', () => {
    const [notDone, done] = buildObjectivesResponse(['build_radiators']).objectives
    expect(notDone && isObjectiveDone(notDone)).toBe(false)
    expect(done && isObjectiveDone(done)).toBe(true)
  })
})

describe('currentGuide', () => {
  it('is the first session until every objective is done, whatever contract step is done', () => {
    const guide = currentGuide(buildObjectivesResponse(['send_rig', 'build_assembler']))
    expect(guide?.title).toBe('First session')
    expect(guide?.doneCount).toBe(1)
  })

  it('is the way to the contracts after it, with the steps already done', () => {
    const guide = currentGuide(buildObjectivesResponse([...FIRST_SESSION_IDS, 'build_assembler']))
    expect(guide?.title).toBe('Unlock contracts')
    expect(guide?.doneCount).toBe(1)
    expect(guide?.next?.id).toBe('open_contracts')
  })

  it('is nothing once contracts are open, even with a step before that was never done', () => {
    expect(
      currentGuide(buildObjectivesResponse([...FIRST_SESSION_IDS, 'open_contracts'])),
    ).toBeNull()
  })
})
