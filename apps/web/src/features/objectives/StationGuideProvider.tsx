import type { ObjectivesResponse } from '@beltwork/contracts'
import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { playerFlag } from '../auth/playerFlag'
import { useAuthSession } from '../auth/useAuthSession'
import { CONTRACTS_PATH } from '../contracts/contractLinks'
import { showRewardCard } from '../effects/rewardCards'
import { doneObjectiveIds, reachedMilestones, type Milestone } from './milestones'
import { currentGuide } from './objectivesModel'
import { readSeenGoals, saveSeenGoals } from './seenGoals'
import {
  StationGuideContext,
  type MilestoneScene,
  type StationGuideContextValue,
} from './stationGuideContext'
import { useObjectives } from './useObjectives'

const contractsOpened = playerFlag('contracts-opened')
const contractsVisited = playerFlag('contracts-visited')

/** The lists that guide the player, and what the game shows when a goal is reached. */
export function StationGuideProvider({ children }: { children: ReactNode }) {
  const { profile } = useAuthSession()
  const { pathname } = useLocation()
  const [scenes, setScenes] = useState<readonly MilestoneScene[]>([])
  const [areContractsNew, setAreContractsNew] = useState(
    () => contractsOpened.isSet(profile.id) && !contractsVisited.isSet(profile.id),
  )

  function handleLoad(response: ObjectivesResponse) {
    const seenIds = readSeenGoals(profile.id)
    saveSeenGoals(profile.id, doneObjectiveIds(response))
    if (seenIds === null) {
      return
    }
    for (const milestone of reachedMilestones(seenIds, response)) {
      if (milestone.kind === 'goals') {
        showRewardCard(goalCard(milestone))
        continue
      }
      setScenes((current) => [...current, milestone])
      if (milestone.kind === 'contracts') {
        contractsOpened.set(profile.id)
        setAreContractsNew(!contractsVisited.isSet(profile.id))
      }
    }
  }
  const response = useObjectives(handleLoad)

  const isOnContracts = pathname === CONTRACTS_PATH
  useEffect(() => {
    if (isOnContracts) {
      contractsVisited.set(profile.id)
    }
  }, [isOnContracts, profile.id])
  if (isOnContracts && areContractsNew) {
    setAreContractsNew(false)
  }

  const value = useMemo<StationGuideContextValue>(
    () => ({
      guide: response === null ? null : currentGuide(response),
      scene: scenes[0] ?? null,
      closeScene: () => setScenes((current) => current.slice(1)),
      areContractsNew,
    }),
    [response, scenes, areContractsNew],
  )
  return <StationGuideContext.Provider value={value}>{children}</StationGuideContext.Provider>
}

function goalCard({ goals, guide }: Extract<Milestone, { kind: 'goals' }>) {
  return {
    title: goals.length === 1 ? 'Goal reached' : `${goals.length} goals reached`,
    text: goals.map(({ title }) => title).join(', '),
    detail: guide.next === null ? null : `Next: ${guide.next.title}`,
    progress: { done: guide.doneCount, total: guide.objectives.length },
    moment: 'goal.reached',
  } as const
}
