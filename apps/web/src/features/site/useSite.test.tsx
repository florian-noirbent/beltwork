import { renderHook, waitFor } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { buildSiteResponse, stubSiteApi } from '../../test/fixtures/siteHarness'
import { useSite } from './useSite'

describe('useSite', () => {
  it('loads once for every page', async () => {
    const site = buildSiteResponse({ publisher: { name: 'Example Games' } })
    const api = stubSiteApi(site)
    const first = renderHook(() => useSite())
    expect(first.result.current).toEqual({ site: null, hasFailed: false })
    await waitFor(() => expect(first.result.current).toEqual({ site, hasFailed: false }))
    first.unmount()

    expect(renderHook(() => useSite()).result.current.site).toEqual(site)
    expect(api.siteRequests).toBe(1)
  })

  it('says that it failed, and tries again on the next page', async () => {
    stubSiteApi(null)
    const { result, unmount } = renderHook(() => useSite())
    await waitFor(() => expect(result.current).toEqual({ site: null, hasFailed: true }))
    unmount()

    stubSiteApi(buildSiteResponse())
    const next = renderHook(() => useSite())
    await waitFor(() => expect(next.result.current.site).not.toBeNull())
  })
})
