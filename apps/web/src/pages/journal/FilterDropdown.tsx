import { t } from '@lingui/core/macro'
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { useOutsidePress } from '../../hooks/useOutsidePress'

type FilterDropdownProps<T extends string> = {
  title: string
  options: readonly { readonly value: T; readonly label: string }[]
  selected: readonly T[]
  /** Whether several options can be on at once. A single choice closes the list. */
  isMultiple: boolean
  /** The value that means no filter: the button then shows the title. */
  neutralValue?: T
  /** The edge of the button that the list lines up with. */
  align: 'left' | 'right'
  onSelect: (value: T) => void
}

/** A button that opens a list of check boxes or radio buttons under it. */
export function FilterDropdown<T extends string>({
  title,
  options,
  selected,
  isMultiple,
  neutralValue,
  align,
  onSelect,
}: FilterDropdownProps<T>) {
  const [isOpen, setIsOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement>(null)
  const buttonRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const listId = useId()
  const close = () => setIsOpen(false)
  useOutsidePress(containerRef, isOpen, close)

  const active = options.filter(
    (option) => option.value !== neutralValue && selected.includes(option.value),
  )
  // On a short window the list could open below its bottom edge.
  useEffect(() => {
    if (isOpen) {
      listRef.current?.scrollIntoView?.({ block: 'nearest' })
    }
  }, [isOpen])

  const summary = active.length > 1 ? t`${active.length} selected` : active[0]?.label

  function handleKeyDown(event: KeyboardEvent) {
    if (event.key === 'Escape' && isOpen) {
      event.stopPropagation()
      close()
      buttonRef.current?.focus()
    }
  }

  return (
    <div
      ref={containerRef}
      className="relative min-w-0 flex-auto sm:max-w-52 sm:flex-1"
      onKeyDown={handleKeyDown}
      onBlur={(event) => {
        // The focus moved to another element; a press on the list itself moves it to none.
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
          close()
        }
      }}
    >
      <button
        ref={buttonRef}
        type="button"
        aria-label={summary === undefined ? title : `${title}: ${summary}`}
        aria-expanded={isOpen}
        aria-controls={isOpen ? listId : undefined}
        onClick={() => setIsOpen((wasOpen) => !wasOpen)}
        className={`flex w-full cursor-pointer items-center justify-between gap-1 rounded-lg border px-2 py-2 sm:px-2.5 text-xs transition ${
          summary === undefined
            ? 'border-slate-300/15 bg-slate-950/55 text-slate-200 hover:border-slate-300/30'
            : 'border-sky-300/35 bg-sky-400/12 text-sky-100'
        }`}
      >
        <span className="truncate">{summary ?? title}</span>
        <svg
          aria-hidden="true"
          viewBox="0 0 12 12"
          className={`size-3 shrink-0 text-slate-400 transition ${isOpen ? 'rotate-180' : ''}`}
        >
          <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </button>
      {isOpen ? (
        <div
          ref={listRef}
          id={listId}
          role="group"
          aria-label={title}
          className={`absolute top-full z-20 mt-1 grid scroll-mb-12 max-h-[min(18rem,50dvh)] w-48 overflow-y-auto rounded-lg border border-slate-300/20 bg-slate-950 p-1 shadow-2xl ${align === 'right' ? 'right-0' : 'left-0'}`}
        >
          {options.map((option) => (
            <label
              key={option.value}
              className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-xs text-slate-200 hover:bg-sky-400/10"
            >
              <input
                type={isMultiple ? 'checkbox' : 'radio'}
                name={listId}
                checked={selected.includes(option.value)}
                onChange={() => onSelect(option.value)}
                // A click on the current choice changes nothing but still closes. The arrow keys
                // also send a click, without a pointer, and must leave the list open.
                onClick={(event) => {
                  if (!isMultiple && event.detail > 0) {
                    close()
                  }
                }}
                className="accent-sky-400"
              />
              {option.label}
            </label>
          ))}
        </div>
      ) : null}
    </div>
  )
}
