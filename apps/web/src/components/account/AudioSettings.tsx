import { type AudioChannel, setAudioOn, useIsAudioOn } from '../../features/audio/audioSettings'
import { isNativeApp } from '../../native/nativeApp'
import {
  stationLabelClassName,
  stationSectionTitleClassName,
  stationSectionWrapperClassName,
} from '../styles'

function AudioSwitch({ channel, label }: { channel: AudioChannel; label: string }) {
  const isOn = useIsAudioOn(channel)

  return (
    <label className="relative flex w-fit cursor-pointer items-center gap-3 py-1">
      <input
        type="checkbox"
        role="switch"
        checked={isOn}
        onChange={(event) => setAudioOn(channel, event.target.checked)}
        className="peer sr-only"
      />
      <span
        aria-hidden="true"
        className="relative h-6 w-11 shrink-0 rounded-full border border-slate-300/20 bg-slate-800 transition-colors duration-200 after:absolute after:left-0.5 after:top-0.5 after:size-4.5 after:rounded-full after:bg-slate-300 after:transition-transform after:duration-200 peer-checked:border-sky-300/50 peer-checked:bg-sky-700 peer-checked:after:translate-x-5 peer-checked:after:bg-sky-50 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-sky-300"
      />
      <span>{label}</span>
    </label>
  )
}

export function AudioSettings() {
  return (
    <section aria-label="Sound" className={stationSectionWrapperClassName}>
      <h2 className={stationSectionTitleClassName}>Sound</h2>
      <AudioSwitch channel="music" label="Music" />
      <AudioSwitch channel="effects" label="Sound effects" />
      {isNativeApp() ? <AudioSwitch channel="vibration" label="Vibration" /> : null}
      <p className={stationLabelClassName}>Saved on this device.</p>
    </section>
  )
}
