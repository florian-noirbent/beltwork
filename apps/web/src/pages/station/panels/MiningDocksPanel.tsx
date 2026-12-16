import { MiningOperationCard } from '../../../components/mining/MiningOperationCard'
import type { BuildingPanelProps } from './types'
import { BuildingPanelShell } from './BuildingPanelShell'
import { EmptyState } from '../../../components/feedback/StateMessages'

/**
 * The mining docks: how many rigs are out of how many, and a card for each rig out with its
 * phase, its cargo and when it arrives (`MiningOperationCard`).
 */
export function MiningDocksPanel({ data, context }: BuildingPanelProps) {
  const activeCount = context.activeMiningOperations.length
  const dockedCount = Math.max(0, context.miningRigCapacity - activeCount)

  return (
    <BuildingPanelShell
      placeholder={`Active rigs: ${activeCount}/${context.miningRigCapacity}`}
      data={data}
      context={context}
      showGoToMap
    >
      <div className="grid gap-2 rounded-md border border-slate-400/30 bg-slate-900/55 p-3 text-sm text-slate-100">
        <p className="m-0 text-slate-200">Mining Rigs</p>
        <p className="m-0 text-xs text-slate-300">Docked: {dockedCount}</p>
        {context.activeMiningOperations.length === 0 ? (
          <EmptyState>No active mining operations.</EmptyState>
        ) : (
          <ul className="m-0 grid list-none gap-2 p-0">
            {context.activeMiningOperations.map((operation) => (
              <MiningOperationCard
                key={operation.id}
                operation={operation}
                uiNowMs={context.uiNowMs}
                isActionPending={context.isActionPending}
                onRecall={(operationId) => {
                  void context.onRecallMiningOperation(operationId)
                }}
              />
            ))}
          </ul>
        )}
      </div>
    </BuildingPanelShell>
  )
}
