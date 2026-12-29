import type { ResourceAmount } from '@beltwork/contracts'
import { receiveGoods } from '@beltwork/domain'
import { recordStationNetWorth } from '../application/leaderboard/station-net-worth.js'
import type { StationJournalRecord } from '../application/ports/station-journal.js'
import { settleStation } from '../application/settle-station.js'
import type { Tx } from '../db/client.js'
import type { AppServices } from '../types/api.js'
import { settleStationDeps } from './station-settlement.js'

type StationGrant = {
  stationId: string
  at: Date
  /** Paid by the treasury. */
  credits: number
  resources: readonly ResourceAmount[]
  ledgerKind: 'shop_grant' | 'daily_gift'
  /** Its metadata also gets the credits and the resources. */
  journal: Omit<StationJournalRecord, 'occurredAt'>
}

/**
 * Gives what the store delivers. The caller holds the station lock. The goods arrive even above the
 * storage capacity, like every other delivery.
 */
export async function grantToStation(
  services: AppServices,
  tx: Tx,
  { stationId, at, credits, resources, ledgerKind, journal }: StationGrant,
): Promise<void> {
  const deps = settleStationDeps(services)
  const settled = await settleStation(deps, tx, {
    stationId,
    effectiveAt: at.getTime(),
    trigger: 'command',
    command: (state) =>
      receiveGoods(
        state,
        resources.map((line) => [line.resource_key, line.amount] as const),
      ),
  })
  if (settled === null) {
    throw new Error(`the station ${stationId} of a grant is gone`)
  }
  const { state } = settled
  await deps.journal.append(tx, state, [
    {
      ...journal,
      occurredAt: state.lastSimulatedAt,
      metadata: { ...journal.metadata, credits, resources },
    },
  ])

  if (credits > 0) {
    await payCredits(services, tx, state.playerId, credits, ledgerKind, at)
    await recordStationNetWorth(deps, tx, {
      ...state,
      walletCredits: state.walletCredits + credits,
    })
  }
}

async function payCredits(
  services: Pick<AppServices, 'ledger'>,
  tx: Tx,
  playerId: string,
  credits: number,
  kind: StationGrant['ledgerKind'],
  effectiveAt: Date,
): Promise<void> {
  const treasuryId = await services.ledger.findTreasuryAccountId(tx)
  const accounts = await services.ledger.findPlayerAccounts(tx, playerId)
  if (treasuryId === null || accounts === null) {
    throw new Error('the treasury or the wallet of a grant does not exist')
  }
  await services.ledger.post(tx, {
    effectiveAt,
    movements: [
      { kind, fromAccountId: treasuryId, toAccountId: accounts.wallet.id, amount: credits },
    ],
  })
}
