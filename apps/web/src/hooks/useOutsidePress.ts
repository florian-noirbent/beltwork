import { useEffect, useRef, type RefObject } from 'react'

/**
 * Calls `onPress` when a pointer goes down outside the element while `isActive`. Not on blur: Safari
 * on a phone does not focus a button that is tapped.
 */
export function useOutsidePress(
  ref: RefObject<HTMLElement | null>,
  isActive: boolean,
  onPress: () => void,
): void {
  const onPressRef = useRef(onPress)
  useEffect(() => {
    onPressRef.current = onPress
  }, [onPress])

  useEffect(() => {
    if (!isActive) {
      return
    }
    function onPointerDown(event: PointerEvent) {
      if (!(event.target instanceof Node && ref.current?.contains(event.target))) {
        onPressRef.current()
      }
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [ref, isActive])
}
