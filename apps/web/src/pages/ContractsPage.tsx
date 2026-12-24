import { useSearchParams } from 'react-router-dom'
import { CONTRACTS_BOARD_PARAM, CONTRACTS_WEEK_PARAM } from '../features/contracts/contractLinks'
import { ContractsWeek } from './contracts/ContractsWeek'

/**
 * Route `/contracts`. `?week=<YYYY-MM-DD>` shows a past week, read-only, and `?board=<contractId>`
 * the full leaderboard of one contract. Below the Trade Dock gate the page is read-only and names
 * the level that opens contracts.
 */
export function ContractsPage() {
  const [searchParams] = useSearchParams()
  const week = searchParams.get(CONTRACTS_WEEK_PARAM)
  const boardContractId = searchParams.get(CONTRACTS_BOARD_PARAM)
  return <ContractsWeek key={week ?? 'current'} week={week} boardContractId={boardContractId} />
}
