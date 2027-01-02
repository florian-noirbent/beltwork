import { t } from '@lingui/core/macro'
import type { ChatReportReason } from '@beltwork/contracts'

export const CHAT_REPORT_REASON_LABELS: Record<ChatReportReason, string> = {
  abuse: t`Insult, hate or threat`,
  sexual: t`Sexual content`,
  spam: t`Spam or scam`,
  other: t`Something else`,
}
