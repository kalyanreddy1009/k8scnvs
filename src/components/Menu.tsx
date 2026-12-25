// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent, ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

interface MenuProps {
  /** What a screen reader hears. It contains the visible text. */
  label: string
  text: string
  icon: LucideIcon
  className?: string
  primary?: boolean
  busy?: boolean
  children: ReactNode
}

function menuButtons(menu: HTMLElement | null): HTMLButtonElement[] {
  return [...menu?.querySelectorAll<HTMLButtonElement>('.menu-items button:not(:disabled)') ?? []]
}

/** A button that opens a short list of actions. Choosing one, Escape, or a click elsewhere closes it. */
export function Menu({ label, text, icon: Icon, className = '', primary = false, busy = false, children }: MenuProps) {
  const menuRef = useRef<HTMLDetailsElement>(null)
  const [open, setOpen] = useState(false)

  function close(returnFocus = false) {
    menuRef.current?.removeAttribute('open')
    if (returnFocus) menuRef.current?.querySelector('summary')?.focus()
  }

  useEffect(() => {
    if (!open) return
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !menuRef.current?.contains(event.target)) close()
    }
    const closeOnEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return
      // Capture and stop: Escape closes the menu first, and only then the inspector.
      event.preventDefault()
      event.stopPropagation()
      close(true)
    }
    document.addEventListener('pointerdown', closeOutside, true)
    document.addEventListener('keydown', closeOnEscape, true)
    return () => {
      document.removeEventListener('pointerdown', closeOutside, true)
      document.removeEventListener('keydown', closeOnEscape, true)
    }
  }, [open])

  function moveFocus(event: KeyboardEvent<HTMLDetailsElement>) {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    if (!open) return
    const buttons = menuButtons(menuRef.current)
    if (buttons.length === 0) return
    event.preventDefault()
    const step = event.key === 'ArrowDown' ? 1 : -1
    const index = buttons.findIndex((button) => button === document.activeElement)
    const next = index < 0 ? (step === 1 ? 0 : buttons.length - 1) : (index + step + buttons.length) % buttons.length
    buttons[next]!.focus()
  }

  // Runs before the item's own onSelect, so focus is back on the summary when a dialog opens.
  function closeBeforeChoice(event: MouseEvent<HTMLDivElement>) {
    const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>('button') : null
    if (button && !button.disabled) close(true)
  }

  return (
    <details
      ref={menuRef}
      className={`menu ${className}`}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      onKeyDown={moveFocus}
    >
      <summary className={`button ${primary ? 'primary' : 'secondary'}`} aria-label={label} title={text} aria-busy={busy}>
        <Icon size={15} aria-hidden="true" />
        <span className="menu-text">{text}</span>
        <ChevronDown className="menu-chevron" size={13} aria-hidden="true" />
      </summary>
      {/* The buttons inside are the controls. This only reacts to a choice bubbling up. */}
      <div className="menu-items" onClickCapture={closeBeforeChoice}>{children}</div>
    </details>
  )
}

export function MenuItem({ label, name, hint, icon: Icon, disabled, onSelect }: {
  label: string
  /** The full accessible name when the visible label alone is not enough. It contains the label. */
  name?: string
  hint?: string
  icon: LucideIcon
  disabled?: boolean
  onSelect: () => void
}) {
  return (
    <button type="button" aria-label={name} disabled={disabled} onClick={onSelect}>
      <Icon size={15} aria-hidden="true" />
      <span className="menu-item-label">{label}</span>
      {/* The space keeps the visible text and the spoken name the same. */}
      {hint && <>{' '}<span className="menu-item-hint">{hint}</span></>}
    </button>
  )
}
