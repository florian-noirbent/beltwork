import { useContext } from 'react'
import { WorldChatContext, type WorldChatFeed } from './worldChatContext'

export function useWorldChat(): WorldChatFeed {
  const chat = useContext(WorldChatContext)
  if (chat === null) {
    throw new Error('useWorldChat must be used within WorldChatProvider')
  }
  return chat
}
