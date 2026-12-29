import type { ChatReportReason } from '@beltwork/contracts'

export const CHAT_REPORT_REASON_LABELS: Record<ChatReportReason, string> = {
  abuse: 'Insult, hate or threat',
  sexual: 'Sexual content',
  spam: 'Spam or scam',
  other: 'Something else',
}
