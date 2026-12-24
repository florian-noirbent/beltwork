import { getCommanderPortraitPath, iconFallbackPaths } from '../../features/station/iconPaths'

type CommanderPortraitProps = {
  /** The portrait, from 1 to `COMMANDER_PORTRAIT_COUNT`. */
  portrait: number
  /** Size, shape and ring of the image. */
  className?: string
}

/**
 * A commander portrait. It is decorative (`alt=""`): the name beside it says who it is. While an
 * image fails to load it shows the first portrait.
 */
export function CommanderPortrait({ portrait, className = '' }: CommanderPortraitProps) {
  return (
    <img
      src={getCommanderPortraitPath(portrait)}
      alt=""
      draggable={false}
      className={`object-cover ${className}`}
      onError={(event) => {
        if (!event.currentTarget.src.endsWith(iconFallbackPaths.portrait)) {
          event.currentTarget.src = iconFallbackPaths.portrait
        }
      }}
    />
  )
}
