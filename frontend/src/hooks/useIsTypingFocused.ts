import { useEffect, useState } from 'react'
import { isKeyboardTypingTarget } from '../utils/keyboardTarget'

/** True while the user's focus is in a text field (input/textarea/select/contenteditable). */
export function useIsTypingFocused(): boolean {
  const [typing, setTyping] = useState(false)
  useEffect(() => {
    const check = () => setTyping(isKeyboardTypingTarget(document.activeElement))
    check()
    document.addEventListener('focusin', check)
    document.addEventListener('focusout', check)
    return () => {
      document.removeEventListener('focusin', check)
      document.removeEventListener('focusout', check)
    }
  }, [])
  return typing
}
