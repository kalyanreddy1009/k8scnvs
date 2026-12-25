// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useId, useRef, useState, type KeyboardEvent, type MouseEvent, type SyntheticEvent } from 'react'
import { Search } from 'lucide-react'
import { searchCommands, type Command, type CommandGroup } from './commandSearch'
import { restoreFocus } from './restoreFocus'

const PAGE_STEP = 8

type Props = {
  open: boolean
  commands: Command[]
  /** Shown in place of "Nothing matches" while there is no list to search. */
  notice?: string
  onClose: () => void
}

function groupResults(results: Command[]): Array<[CommandGroup, Command[]]> {
  const groups = new Map<CommandGroup, Command[]>()
  for (const command of results) groups.set(command.group, [...(groups.get(command.group) ?? []), command])
  return [...groups]
}

// The opener was removed or can no longer take focus (a closed menu item, say).
function mainFallback(): HTMLElement | null {
  const main = document.querySelector<HTMLElement>('main')
  if (main && !main.hasAttribute('tabindex')) main.tabIndex = -1
  return main
}

function stopKey(event: SyntheticEvent) {
  event.stopPropagation()
}

export function CommandPalette({ open, commands, notice, onClose }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const openerRef = useRef<Element | null>(null)
  const pressedBackdrop = useRef(false)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open) {
      if (dialog.open) return
      openerRef.current = document.activeElement
      dialog.showModal()
      dialog.querySelector('input')?.focus()
      return
    }
    if (dialog.open) dialog.close()
    restoreFocus(openerRef.current, mainFallback)
    openerRef.current = null
  }, [open])

  function handleKeyDown(event: KeyboardEvent<HTMLDialogElement>) {
    // The page behind listens for keys on the document, for example Escape to close its inspector.
    event.stopPropagation()
    const isToggle = (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k'
    if (event.key !== 'Escape' && !isToggle) return
    event.preventDefault()
    onClose()
  }

  function handleClick(event: MouseEvent<HTMLDialogElement>) {
    if (pressedBackdrop.current && event.target === event.currentTarget) onClose()
  }

  return (
    <dialog
      className="palette"
      ref={dialogRef}
      aria-label="Command palette"
      onKeyDown={handleKeyDown}
      onKeyUp={stopKey}
      onKeyPress={stopKey}
      onPointerDown={(event) => { pressedBackdrop.current = event.target === event.currentTarget }}
      onClick={handleClick}
      onCancel={(event) => { event.preventDefault(); onClose() }}
      // Only report closes the browser made itself; closing because `open` turned false is not news.
      onClose={() => { if (open && !dialogRef.current?.open) onClose() }}
    >
      {open && <PaletteBody commands={commands} notice={notice} onClose={onClose} />}
    </dialog>
  )
}

// Mounted only while open, so the query and the active row start fresh every time.
function PaletteBody({ commands, notice, onClose }: Omit<Props, 'open'>) {
  const baseId = useId()
  const listId = `${baseId}-list`
  const listRef = useRef<HTMLDivElement>(null)
  const [query, setQuery] = useState('')
  const [chosenId, setChosenId] = useState<string | null>(null)

  const groups = groupResults(searchCommands(commands, query))
  const rows = groups.flatMap(([, items]) => items)
  const enabled = rows.filter((command) => !command.disabled)
  const active = enabled.find((command) => command.id === chosenId) ?? enabled[0]
  const optionId = (command: Command) => `${baseId}-option-${encodeURIComponent(command.id)}`
  const activeId = active ? optionId(active) : undefined
  const isFirstRow = active !== undefined && active === enabled[0]

  useEffect(() => {
    if (!activeId) return
    // The first row scrolls to the very top so that its group heading shows too.
    if (isFirstRow && listRef.current) listRef.current.scrollTop = 0
    else document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' })
  }, [activeId, isFirstRow, query])

  function run(command: Command) {
    if (command.disabled) return
    onClose()
    // Wait for the dialog to close so a command that moves focus wins over the focus return.
    requestAnimationFrame(() => command.run())
  }

  function move(step: number, wrap: boolean) {
    if (!active) return
    const next = enabled.indexOf(active) + step
    const index = wrap
      ? (next + enabled.length) % enabled.length
      : Math.min(Math.max(next, 0), enabled.length - 1)
    setChosenId(enabled[index].id)
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return
    const steps: Record<string, [number, boolean]> = {
      ArrowDown: [1, true],
      ArrowUp: [-1, true],
      PageDown: [PAGE_STEP, false],
      PageUp: [-PAGE_STEP, false],
    }
    const step = steps[event.key]
    if (!step && event.key !== 'Enter' && event.key !== 'Tab') return
    // Tab is swallowed too: the input is the palette's only tab stop.
    event.preventDefault()
    if (step) move(...step)
    else if (event.key === 'Enter' && active) run(active)
  }

  return (
    <div
      className="palette-panel"
      // Pressing a row or the chrome must not take focus from the input. The list itself is left alone for its scrollbar.
      onMouseDown={(event) => {
        if (event.target !== listRef.current && !(event.target instanceof HTMLInputElement)) event.preventDefault()
      }}
    >
      <div className="palette-search">
        <Search size={16} aria-hidden="true" />
        <input
          type="text"
          role="combobox"
          aria-label="Search commands and resources"
          aria-expanded={rows.length > 0}
          aria-controls={listId}
          aria-activedescendant={activeId}
          aria-autocomplete="list"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="go"
          placeholder="Search or jump to"
          value={query}
          onChange={(event) => { setQuery(event.target.value); setChosenId(null) }}
          onKeyDown={handleKeyDown}
        />
      </div>

      <div className="palette-list" id={listId} ref={listRef} role="listbox" aria-label="Results" tabIndex={-1}>
        {groups.map(([group, items], groupIndex) => (
          <div key={group} role="group" aria-labelledby={`${baseId}-group-${groupIndex}`}>
            <div className="palette-heading" id={`${baseId}-group-${groupIndex}`} role="presentation">{group}</div>
            {items.map((command) => (
              <div
                className="palette-option"
                key={command.id}
                id={optionId(command)}
                role="option"
                aria-selected={command === active}
                aria-disabled={command.disabled || undefined}
                onPointerMove={() => { if (!command.disabled) setChosenId(command.id) }}
                onClick={() => run(command)}
              >
                <command.icon size={16} aria-hidden="true" />
                <span className="palette-title">{command.title}</span>
                {command.detail && <span className="palette-detail">{command.detail}</span>}
                {command.shortcut && <kbd className="palette-shortcut">{command.shortcut}</kbd>}
              </div>
            ))}
          </div>
        ))}
      </div>

      <p className="palette-empty" role="status">{notice ?? (rows.length === 0 ? `Nothing matches “${query}”.` : '')}</p>
      <div className="visually-hidden" aria-live="polite">
        {rows.length > 0 ? `${rows.length} ${rows.length === 1 ? 'result' : 'results'}` : ''}
      </div>

      <div className="palette-footer">
        <span><kbd>↑↓</kbd> to move</span>
        <span><kbd>Enter</kbd> to open</span>
        <span><kbd>Esc</kbd> to close</span>
      </div>
    </div>
  )
}
