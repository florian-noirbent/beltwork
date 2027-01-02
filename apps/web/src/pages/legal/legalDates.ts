import { dateLocale } from '../../i18n/format'

/** Change it with the text of any legal page. */
export const LEGAL_UPDATED_ON = new Intl.DateTimeFormat(dateLocale(), { dateStyle: 'long' }).format(
  new Date(2026, 11, 31),
)
