/**
 * The line icons of the interface: one stroke weight, one 24 px grid, `currentColor`, so an icon
 * takes the colour and hover state of the text beside it. They are decorative: the text or the
 * `aria-label` next to them names the action.
 */

const paths = {
  station: (
    <>
      <circle cx="12" cy="12" r="3.2" />
      <ellipse cx="12" cy="12" rx="9" ry="3.6" />
      <path d="M12 3v5.8M12 15.2V21" />
    </>
  ),
  journal: (
    <>
      <path d="M6 3.5h10.5A1.5 1.5 0 0 1 18 5v15.5H7.5A1.5 1.5 0 0 1 6 19z" />
      <path d="M6 17.5h12M9.5 8h5M9.5 11.5h5" />
    </>
  ),
  map: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="4.5" strokeDasharray="2 2.4" />
      <path d="M12 12l5.6-5.6" />
      <circle cx="16.4" cy="16.2" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  market: (
    <>
      <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
      <path d="M4 10l6-6 6 9 5-5" strokeOpacity="0.55" />
    </>
  ),
  contracts: (
    <>
      <path d="M7 3.5h7.5L19 8v12.5H7z" />
      <path d="M14.5 3.5V8H19M10 12.5h6M10 16h4" />
    </>
  ),
  leaderboard: (
    <>
      <path d="M8 21V11H3.5v10M15.5 21V14H20.5v7M8 21h7.5V6H8z" />
      <path d="M11.75 2.5l.6 1.3 1.4.2-1 1 .25 1.4-1.25-.7-1.25.7.25-1.4-1-1 1.4-.2z" />
    </>
  ),
  account: (
    <>
      <circle cx="12" cy="8.5" r="3.8" />
      <path d="M4.5 20.5c1.2-3.6 4-5.3 7.5-5.3s6.3 1.7 7.5 5.3" />
    </>
  ),
  refresh: (
    <>
      <path d="M20 11a8 8 0 1 0-2.3 5.7" />
      <path d="M20 4.5V11h-6.5" />
    </>
  ),
  power: (
    <>
      <path d="M12 3v8" />
      <path d="M7.2 6.2a7.5 7.5 0 1 0 9.6 0" />
    </>
  ),
  menu: <path d="M4 7h16M4 12h16M4 17h10" />,
  close: <path d="M6 6l12 12M18 6L6 18" />,
  bolt: <path d="M13 2.5L5 13.5h6l-1 8 8-11h-6z" />,
  heat: (
    <>
      <path d="M12 3.5c0 3-3.5 4.5-3.5 8.5a3.5 3.5 0 0 0 7 0c0-1.7-.8-2.7-1.6-3.7" />
      <path d="M12 20.5a6.5 6.5 0 0 0 6.5-6.5c0-3.8-2.6-6-4-8" strokeOpacity="0.5" />
    </>
  ),
  storage: (
    <>
      <path d="M3.5 8L12 3.5 20.5 8v8.5L12 21l-8.5-4.5z" />
      <path d="M3.5 8L12 12.5 20.5 8M12 12.5V21" />
    </>
  ),
  credits: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M14.8 9.2A3.6 3.6 0 0 0 12 8c-2.2 0-4 1.8-4 4s1.8 4 4 4a3.6 3.6 0 0 0 2.8-1.2" />
    </>
  ),
  check: <path d="M5 12.5l4.2 4.2L19 7" />,
} as const

/** The name of an interface icon. */
export type UiIconName = keyof typeof paths

type UiIconProps = {
  name: UiIconName
  /** Size class, `size-4` by default. */
  className?: string
}

export function UiIcon({ name, className = 'size-4' }: UiIconProps) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`shrink-0 ${className}`}
    >
      {paths[name]}
    </svg>
  )
}
