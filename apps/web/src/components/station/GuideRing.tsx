import { useGuideRing } from '../../features/objectives/useGuideRing'

/** Renders nothing: it rings what the page shows. */
export function GuideRing() {
  useGuideRing()
  return null
}
