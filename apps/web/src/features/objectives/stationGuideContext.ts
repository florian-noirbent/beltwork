import { createContext } from 'react'
import type { Milestone } from './milestones'
import type { StationGuide } from './objectivesModel'

/** A milestone that takes the whole screen. */
export type MilestoneScene = Exclude<Milestone, { kind: 'goals' }>

export type StationGuideContextValue = {
  /** `null` until the first load and once contracts are open. */
  guide: StationGuide | null
  /** The one to show now. */
  scene: MilestoneScene | null
  closeScene: () => void
  /** The contracts opened, and the player has not looked at their page yet. */
  areContractsNew: boolean
}

export const StationGuideContext = createContext<StationGuideContextValue | null>(null)
