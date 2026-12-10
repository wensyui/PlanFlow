import { useEffect, useRef, useState } from 'react'
import { isMobileUi } from './mobileUi'

/** Stable serialization of a form's current values, including hidden inputs. */
export function formSignature(form: HTMLFormElement | null): string {
  if (!form) return ''
  const parts: string[] = []
  new FormData(form).forEach((value, key) => {
    if (typeof value === 'string') parts.push(`${key}=${value}`)
  })
  return parts.join('\u0001')
}

/**
 * Mobile-only unsaved-form guard. Desktop calls onClose directly, exactly as
 * before. The returned ConfirmDialog state is rendered by the caller so it is
 * registered as a normal back layer on top of the form modal.
 */
export function useMobileFormGuard(onClose: () => void) {
  const formRef = useRef<HTMLFormElement>(null)
  const initialRef = useRef<string | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    initialRef.current = formSignature(formRef.current)
  }, [])

  const requestClose = () => {
    if (isMobileUi() && initialRef.current !== null && formSignature(formRef.current) !== initialRef.current) {
      setConfirmOpen(true)
      return
    }
    closeRef.current()
  }
  const discardAndClose = () => {
    setConfirmOpen(false)
    closeRef.current()
  }
  const cancelDiscard = () => setConfirmOpen(false)

  return { formRef, confirmOpen, requestClose, discardAndClose, cancelDiscard }
}
