import { apiRoutes } from '@beltwork/contracts'
import { describe, expect, it } from 'vitest'
import { ApiRequestError } from '../../../../api/errors'
import { constructionErrorMessage, isConstructionRefusal } from './constructionErrors'

function refusal(code: 'insufficient_resources' | 'construction_queue_full' | 'slot_occupied') {
  return new ApiRequestError(apiRoutes.station.createBuilding, 409, code)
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

  it('falls back to a generic sentence for any other failure', () => {
    const outage = new ApiRequestError(apiRoutes.station.createBuilding, 503, null)

    expect(constructionErrorMessage('build', outage)).toBe('Build failed. Please try again.')
    expect(constructionErrorMessage('upgrade', new Error('offline'))).toBe(
      'Upgrade failed. Please try again.',
    )
    expect(isConstructionRefusal(outage)).toBe(false)
  })
})
