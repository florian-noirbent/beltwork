import { iconFallbackPaths, type IconFamily } from '../../features/station/iconPaths'

type CatalogIconProps = {
  /** Path of the icon, such as `catalog.resources.iconPath(id)`. */
  src: string
  /** Family of the icon, whose fallback replaces an icon that fails to load. */
  family: IconFamily
  alt: string
  className: string
}

/**
 * The icon of a catalog entry. An icon that fails to load is replaced once by the fallback icon of
 * its family, so a missing asset never leaves a broken image.
 */
export function CatalogIcon({ src, family, alt, className }: CatalogIconProps) {
  return (
    <img
      src={src}
      alt={alt}
      className={className}
      onError={(event) => {
        if (event.currentTarget.src.endsWith(iconFallbackPaths[family])) {
          return
        }
        event.currentTarget.src = iconFallbackPaths[family]
      }}
    />
  )
}
