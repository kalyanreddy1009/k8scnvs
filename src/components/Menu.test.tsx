// SPDX-License-Identifier: AGPL-3.0-only
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { Box } from 'lucide-react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Menu, MenuItem } from './Menu'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

// jsdom does not fire 'toggle' for <details>, so it is sent by hand when the summary is clicked.
function openMenu(): HTMLDetailsElement {
  const details = screen.getByLabelText('Import files').closest('details') as HTMLDetailsElement
  fireEvent.click(screen.getByLabelText('Import files'))
  details.open = true
  fireEvent(details, new Event('toggle'))
  return details
}

function renderMenu(onSelect = vi.fn()) {
  render(
    <>
      <p>Outside</p>
      <Menu label="Import files" text="Import" icon={Box}>
        <MenuItem label="YAML file" name="Import YAML file" icon={Box} onSelect={onSelect} />
        <MenuItem label="Folder" icon={Box} disabled onSelect={vi.fn()} />
        <MenuItem label="ZIP archive" icon={Box} onSelect={vi.fn()} />
        <MenuItem label="Examples" icon={Box} onSelect={vi.fn()} />
      </Menu>
    </>,
  )
  return { onSelect }
}

describe('Menu', () => {
  it('opens when its summary is chosen and lists the enabled and disabled items', () => {
    renderMenu()

    const details = openMenu()

    expect(details.open).toBe(true)
    expect(screen.getByRole('button', { name: 'Import YAML file' })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Folder/ }).hasAttribute('disabled')).toBe(true)
  })

  it('moves focus down through enabled items and wraps back to the first', () => {
    renderMenu()
    openMenu()

    screen.getByRole('button', { name: 'Import YAML file' }).focus()

    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /ZIP archive/ }))

    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /Examples/ }))

    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Import YAML file' }))
  })

  it('moves focus up through enabled items, skipping the disabled one, and wraps to the last', () => {
    renderMenu()
    openMenu()

    fireEvent.keyDown(screen.getByRole('button', { name: 'Import YAML file' }), { key: 'ArrowUp' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /Examples/ }))

    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' })
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /ZIP archive/ }))
  })

  it('closes on Escape and returns focus to the summary', () => {
    renderMenu()
    const details = openMenu()
    screen.getByRole('button', { name: /ZIP archive/ }).focus()

    fireEvent.keyDown(document, { key: 'Escape' })

    expect(details.open).toBe(false)
    expect(document.activeElement).toBe(screen.getByLabelText('Import files'))
  })

  it('closes when the pointer is pressed outside the menu', () => {
    renderMenu()
    const details = openMenu()

    fireEvent.pointerDown(screen.getByText('Outside'))

    expect(details.open).toBe(false)
  })

  it('calls onSelect for the chosen item and closes the menu', () => {
    const { onSelect } = renderMenu()
    const details = openMenu()

    fireEvent.click(screen.getByRole('button', { name: 'Import YAML file' }))

    expect(onSelect).toHaveBeenCalledTimes(1)
    expect(details.open).toBe(false)
  })
})
