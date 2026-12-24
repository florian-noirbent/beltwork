import { iconFallbackPaths, type IconFamily } from '../../features/station/iconPaths'

type CatalogIconProps = {
  src: string
  family: IconFamily
  alt: string
  className: string
}

/** An icon that fails to load is replaced once by the fallback icon of its family. */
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
