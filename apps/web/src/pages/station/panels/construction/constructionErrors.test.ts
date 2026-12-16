import { apiRoutes } from '@beltwork/contracts'
import { describe, expect, it } from 'vitest'
import { ApiRequestError } from '../../../../api/errors'
import { constructionErrorMessage, isConstructionRefusal } from './constructionErrors'

function refusal(code: 'insufficient_resources' | 'construction_queue_full' | 'slot_occupied') {
  return new ApiRequestError(apiRoutes.station.createBuilding, 409, code)
}

function cancelRefusal(status: 404 | 409, code: 'building_not_found' | 'construction_not_running') {
  return new ApiRequestError(apiRoutes.station.updateBuilding, status, code)
}

describe('construction errors', () => {
  it('describes each refusal by its code and asks for a reload of the snapshot', () => {
    expect(constructionErrorMessage('build', refusal('insufficient_resources'))).toBe(
      'The station does not hold the cost any more.',
    )
    expect(constructionErrorMessage('upgrade', refusal('construction_queue_full'))).toBe(
      'Another construction or upgrade is already running.',
    )
    expect(constructionErrorMessage('build', refusal('slot_occupied'))).toBe(
      'This slot is no longer empty.',
    )
    expect(isConstructionRefusal(refusal('insufficient_resources'))).toBe(true)
  })

  it('describes the life support gate of a factory upgrade', () => {
    const gated = new ApiRequestError(
      apiRoutes.station.updateBuilding,
      409,
      'life_support_level_too_low',
    )

    expect(constructionErrorMessage('upgrade', gated)).toBe(
      'Life support does not allow this factory level yet.',
    )
    expect(isConstructionRefusal(gated)).toBe(true)
  })

  it('describes the refusals of a cancel, including a building that is gone', () => {
    const finished = cancelRefusal(409, 'construction_not_running')
    const gone = cancelRefusal(404, 'building_not_found')

    expect(constructionErrorMessage('cancel', finished)).toBe(
      'The building has no construction or upgrade to cancel any more.',
    )
    expect(constructionErrorMessage('cancel', gone)).toBe('The building no longer exists.')
    expect(isConstructionRefusal(finished)).toBe(true)
    expect(isConstructionRefusal(gone)).toBe(true)
  })

  it('falls back to a generic sentence for any other failure', () => {
    const outage = new ApiRequestError(apiRoutes.station.createBuilding, 503, null)

    expect(constructionErrorMessage('build', outage)).toBe('Build failed. Please try again.')
    expect(constructionErrorMessage('upgrade', new Error('offline'))).toBe(
      'Upgrade failed. Please try again.',
    )
    expect(constructionErrorMessage('cancel', outage)).toBe('Cancel failed. Please try again.')
    expect(isConstructionRefusal(outage)).toBe(false)
  })
})
