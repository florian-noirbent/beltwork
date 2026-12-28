type HoneypotFieldProps = {
  value: string
  onChange: (value: string) => void
}

/**
 * A field that only a bot fills in: the API then drops the message. It is out of the window, not
 * `hidden`, since some bots skip hidden fields. Assistive technology, Tab and password managers
 * skip it.
 */
export function HoneypotField({ value, onChange }: HoneypotFieldProps) {
  return (
    <div aria-hidden="true" className="absolute top-0 -left-[200vw]">
      <label>
        Website
        <input
          type="text"
          name="website"
          tabIndex={-1}
          autoComplete="off"
          data-1p-ignore="true"
          data-lpignore="true"
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      </label>
    </div>
  )
}
