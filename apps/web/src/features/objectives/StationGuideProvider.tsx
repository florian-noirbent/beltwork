import { plural, t } from '@lingui/core/macro'
import type { ObjectivesResponse } from '@beltwork/contracts'
import { type ReactNode, useEffect, useEffectEvent, useMemo, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { playerFlag } from '../auth/playerFlag'
import { useAuthSession } from '../auth/useAuthSession'
import { CONTRACTS_PATH } from '../contracts/contractLinks'
import { showRewardCard } from '../effects/rewardCards'
import { doneObjectiveIds, reachedMilestone, type Milestone } from './milestones'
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

  /** A goal reached behind another tab waits until the player is back. */
  function tellMilestones(response: ObjectivesResponse) {
    if (document.visibilityState === 'hidden') {
      return
    }
    const seenIds = readSeenGoals(profile.id)
    saveSeenGoals(profile.id, [...(seenIds ?? []), ...doneObjectiveIds(response)])
    if (seenIds === null) {
      return
    }
    const milestone = reachedMilestone(seenIds, response)
    if (milestone === null) {
      return
    }
    if (milestone.kind === 'goals') {
      showRewardCard(goalCard(milestone))
      return
    }
    setScenes((current) => [...current, milestone])
    if (milestone.kind === 'contracts') {
      contractsOpened.set(profile.id)
      setAreContractsNew(!contractsVisited.isSet(profile.id))
    }
  }
  const response = useObjectives(tellMilestones)
  const handleVisibilityChange = useEffectEvent(() => {
    if (response !== null) {
      tellMilestones(response)
    }
  })
  useEffect(() => {
    const listener = () => handleVisibilityChange()
    document.addEventListener('visibilitychange', listener)
    return () => document.removeEventListener('visibilitychange', listener)
  }, [])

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
    title: t`${plural(goals.length, { one: 'Goal reached', other: '# goals reached' })}`,
    text: goals.map(({ title }) => title).join(', '),
    detail: guide.next === null ? null : t`Next: ${guide.next.title}`,
    progress: { done: guide.doneCount, total: guide.objectives.length },
    moment: 'goal.reached',
  } as const
}
