import { useEffect } from 'react'
import { recentActionPoint } from '../../features/effects/actionFeedback'
import { playDeparture } from '../../features/effects/effectsStage'
import { loadImage, sharedImages } from '../render/loadImage'
import { shipSprites } from '../station/stationArt'

const imagePath = shipSprites.freighter.path

/** A small freighter flies off the button that sent it. */
export function useFreighterDeparture(): () => void {
  // So that it is there when the player presses the button.
  useEffect(() => {
    loadImage(imagePath, sharedImages)
  }, [])
  return depart
}

function depart() {
  const from = recentActionPoint()
  if (from !== null) {
    playDeparture(from, imagePath)
  }
}
