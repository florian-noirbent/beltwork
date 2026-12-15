import { DOMAIN_ERROR_CODES, DomainError } from '@beltwork/domain'
import { describe, expect, it } from 'vitest'
import { ApiError } from './api-error.js'
import {
  apiErrorFromDomainError,
  DOMAIN_ERROR_API_CODES,
  type DomainErrorApiCodes,
} from './domain-error.js'

describe('apiErrorFromDomainError', () => {
  it('places every domain code, and nothing else', () => {
    expect(Object.keys(DOMAIN_ERROR_API_CODES).sort()).toEqual([...DOMAIN_ERROR_CODES].sort())
  })

  it('leaves a code mapped to null unmapped, so it answers 500', () => {
    expect(apiErrorFromDomainError(new DomainError('invalid_level'))).toBeUndefined()
    expect(apiErrorFromDomainError(new DomainError('invalid_prerequisite'))).toBeUndefined()
  })

  it('builds the ApiError of a mapped code', () => {
    const table: DomainErrorApiCodes = {
      invalid_level: 'building_not_found',
      invalid_prerequisite: null,
    }
    const apiError = apiErrorFromDomainError(new DomainError('invalid_level'), table)
    expect(apiError).toBeInstanceOf(ApiError)
    expect(apiError?.code).toBe('building_not_found')
    expect(apiError?.status).toBe(404)
    expect(apiError?.body).toEqual({ error: 'building_not_found' })
  })
})
