import { t } from '@lingui/core/macro'
import { UiIcon } from '../../components/icons/UiIcon'

const buttonClassNames = {
  on: 'border-yellow-300 bg-yellow-300/20 text-yellow-200 shadow-[0_0_16px_rgb(253_224_71/0.35)] hover:bg-yellow-300/30',
  off: 'border-slate-300/14 bg-slate-950/70 text-slate-200 hover:border-slate-300/30 hover:text-white',
} as const

type SwapModeOverlayProps = {
  isOn: boolean
  /** Of the building that is picked and waits for its new slot. */
  heldName: string | null
  onToggle: () => void
}

/** The button of the swap mode in the corner of the scene and, while it is on, its yellow border. */
export function SwapModeOverlay({ isOn, heldName, onToggle }: SwapModeOverlayProps) {
  return (
    <>
      {isOn ? (
        <div className="pointer-events-none absolute inset-0 z-10 rounded-2xl border-4 border-yellow-300 shadow-[inset_0_0_32px_rgb(253_224_71/0.35)]" />
      ) : null}
      <p
        role="status"
        className={`pointer-events-none absolute inset-x-0 bottom-4 z-10 m-0 flex justify-center px-6 text-center text-xs ${isOn ? '' : 'invisible'}`}
      >
        {isOn ? (
          <span className="rounded-full border border-yellow-300/60 bg-slate-950/90 px-3 py-1 text-yellow-200">
            {heldName === null
              ? t`Drag a building to another slot`
              : t`Choose the new slot of ${heldName}`}
          </span>
        ) : null}
      </p>
      <button
        type="button"
        aria-label={t`Move buildings`}
        aria-pressed={isOn}
        title={isOn ? t`Stop moving buildings` : t`Move buildings`}
        onClick={onToggle}
        className={`absolute top-3 right-3 z-10 grid size-10 cursor-pointer place-items-center rounded-xl border backdrop-blur-md transition ${buttonClassNames[isOn ? 'on' : 'off']}`}
      >
        <UiIcon name="swap" className="size-5" />
      </button>
    </>
  )
}
