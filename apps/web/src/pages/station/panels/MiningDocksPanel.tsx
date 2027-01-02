import { t } from '@lingui/core/macro'
import { Trans } from '@lingui/react/macro'
import { MiningOperationCard } from '../../../components/mining/MiningOperationCard'
import { WaitingTripList } from '../../../components/mining/WaitingTripList'
import type { BuildingPanelProps } from './types'
import { BuildingPanelShell } from './BuildingPanelShell'
import { EmptyState } from '../../../components/feedback/StateMessages'

export function MiningDocksPanel({ data, context }: BuildingPanelProps) {
  const activeCount = context.activeMiningOperations.length
  const dockedCount = Math.max(0, context.miningRigCapacity - activeCount)

  return (
    <BuildingPanelShell
      placeholder={t`Active rigs: ${activeCount}/${context.miningRigCapacity}`}
      data={data}
      context={context}
      showGoToMap
    >
      <div className="grid gap-2 rounded-md border border-slate-400/30 bg-slate-900/55 p-3 text-sm text-slate-100">
        <p className="m-0 text-slate-200">
          <Trans>Mining Rigs</Trans>
        </p>
        <p className="m-0 text-xs text-slate-300">
          <Trans>Docked: {dockedCount}</Trans>
        </p>
        {context.activeMiningOperations.length === 0 ? (
          <EmptyState>
            <Trans>No active mining operations.</Trans>
          </EmptyState>
        ) : (
          <ul className="m-0 grid list-none gap-2 p-0">
            {context.activeMiningOperations.map((operation) => (
              <MiningOperationCard
                key={operation.id}
                operation={operation}
                isActionPending={context.isActionPending}
                onRecall={(operationId) => {
                  void context.onRecallMiningOperation(operationId)
                }}
              />
            ))}
          </ul>
        )}
        <WaitingTripList
          trips={context.miningQueue.trips}
          isActionPending={context.isActionPending}
          onCancel={(tripId) => {
            void context.onCancelWaitingTrip(tripId)
          }}
        />
      </div>
    </BuildingPanelShell>
  )
}
