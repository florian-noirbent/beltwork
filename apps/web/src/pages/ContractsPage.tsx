import { useSearchParams } from 'react-router-dom'
import { CONTRACTS_BOARD_PARAM, CONTRACTS_WEEK_PARAM } from '../features/contracts/contractLinks'
import { ContractsWeek } from './contracts/ContractsWeek'

/**
 * Route `/contracts`: the delivery contracts of a week (ADR-0011), grouped by issuer, with the
 * Aldrin Cycler seen from the player's station. `?week=<YYYY-MM-DD>` shows a past week with its
 * final boards, read-only; `?board=<contractId>` opens the full leaderboard of one contract of the
 * week. Contracts are late game: the shell shows the navigation entry only at the Trade Dock gate,
 * and below it this page, opened by its address, is read-only and names the level that opens
 * contracts.
 */
export function ContractsPage() {
  const [searchParams] = useSearchParams()
  const week = searchParams.get(CONTRACTS_WEEK_PARAM)
  const boardContractId = searchParams.get(CONTRACTS_BOARD_PARAM)
  return <ContractsWeek key={week ?? 'current'} week={week} boardContractId={boardContractId} />
}
