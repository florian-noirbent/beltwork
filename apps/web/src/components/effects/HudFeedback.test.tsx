import { render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { expectGains } from '../../features/effects/gainFlight'
import { showGainOrigins } from '../../features/effects/gainOrigin'
import { onMoment, type GameMoment } from '../../features/effects/gameMoments'
import { StationContext, type StationContextValue } from '../../features/station/stationContext'
import { WalletContext } from '../../features/wallet/walletContext'
import type { Wallet } from '../../features/wallet/walletModels'
import { CatalogTestProvider } from '../../test/fixtures/CatalogTestProvider'
import { buildStationContextValue } from '../../test/fixtures/stationContext'
import { buildWalletContextValue } from '../../test/fixtures/walletContext'
import { HudFeedback } from './HudFeedback'

/** Only its presence counts here. */
const playerStation = {} as StationContextValue['playerStation']

function hud(wallet: Wallet | null, water: number | null) {
  const inventory = water === null ? [] : [{ resourceKey: 'water', amount: water }]
  return (
    <CatalogTestProvider>
      <WalletContext.Provider value={buildWalletContextValue({ wallet })}>
        <StationContext.Provider
          value={buildStationContextValue({
            playerStation: water === null ? null : playerStation,
            inventory,
          })}
        >
          <HudFeedback />
        </StationContext.Provider>
      </WalletContext.Provider>
    </CatalogTestProvider>
  )
}
const credits = (balanceCredits: number): Wallet => ({ balanceCredits, inTransitCredits: 0 })

describe('HudFeedback', () => {
  const moments: GameMoment[] = []
  let stop: () => void

  beforeEach(() => {
    moments.length = 0
    stop = onMoment((moment) => moments.push(moment))
  })
  afterEach(() => stop())

  it('takes the first answers for no gain', () => {
    const { rerender } = render(hud(null, null))
    rerender(hud(credits(5_000), 40))

    expect(moments).toEqual([])
  })

  it('announces what the player gains, and not what they spend', () => {
    const { rerender } = render(hud(credits(5_000), 40))

    rerender(hud(credits(5_200), 40))
    expect(moments).toEqual(['credits.gained'])

    rerender(hud(credits(100), 90))
    expect(moments).toEqual(['credits.gained', 'goods.gained'])

    rerender(hud(credits(100), 10))
    expect(moments).toHaveLength(2)
  })

  it('leaves out, once, a gain that the page shows itself', () => {
    const { rerender } = render(hud(credits(5_000), 40))
    expectGains({ credits: 4_000, resources: [{ resource_key: 'water', amount: 40 }] }, 60_000)
    rerender(hud(credits(9_000), 80))
    expect(moments).toEqual([])

    rerender(hud(credits(13_000), 120))
    expect(moments).toEqual(['credits.gained', 'goods.gained'])
  })

  it('names the moment that the page gives for a gain', () => {
    const { rerender } = render(hud(credits(5_000), 40))
    const end = showGainOrigins(() => ({ at: { x: 0, y: 0 }, moment: 'factory.cycle' }))
    rerender(hud(credits(5_000), 50))
    end()
    rerender(hud(credits(5_000), 60))
    expect(moments).toEqual(['factory.cycle', 'goods.gained'])
  })
})
