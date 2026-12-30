import type { Ref } from 'react'
import { CLOSED_GIFT_IMAGE_PATH, DAILY_GIFT_IMAGE_PATH } from '../../features/shop/shopModels'
import { StoreImage } from './StoreImage'

type GiftPodProps = {
  /** `rattling` waits for the answer of the server, and `opening` plays once and ends open. */
  state: 'closed' | 'rattling' | 'opening' | 'open'
  ref?: Ref<HTMLDivElement>
}

const CLOSED_POD_ANIMATIONS = {
  closed: '',
  rattling: 'animate-pod-rattle',
  opening: 'animate-pod-open',
}

/** The supply pod of the daily gift. The closed picture lies over the open one until it bursts. */
export function GiftPod({ state, ref }: GiftPodProps) {
  return (
    <div ref={ref} className="relative overflow-hidden rounded-xl">
      <StoreImage src={DAILY_GIFT_IMAGE_PATH} />
      {state === 'open' ? null : (
        <div className={`absolute inset-0 ${CLOSED_POD_ANIMATIONS[state]}`}>
          <StoreImage src={CLOSED_GIFT_IMAGE_PATH} />
        </div>
      )}
      {state === 'opening' ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 animate-pod-flash bg-[radial-gradient(circle,rgb(255_244_214),rgb(242_182_94/0.7)_45%,transparent_80%)] opacity-0"
        />
      ) : null}
    </div>
  )
}
