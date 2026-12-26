// SPDX-License-Identifier: AGPL-3.0-only
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { HelperSetup } from './HelperSetup'

function renderSetup(onCheckAgain: () => Promise<void> = vi.fn().mockResolvedValue(undefined)) {
  render(<HelperSetup
    title="Turn on the render helper"
    status="The helper is missing."
    summary="A helper runs the renderers."
    benefits={['Render charts.', 'Render overlays.', 'Compare renders.']}
    docker="docker run example"
    source="npm run helper:dev"
    privacy="Rendering runs on your machine."
    still="helm-100"
    onCheckAgain={onCheckAgain}
  />)
}

async function clickCheckAgain() {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }))
  })
}

afterEach(() => cleanup())

describe('HelperSetup', () => {
  it('names the panel, lists the benefits and offers both ways to turn the helper on', () => {
    renderSetup()

    expect(screen.getByRole('region', { name: 'Turn on the render helper' })).toBeTruthy()
    expect(screen.getByRole('status').textContent).toBe('The helper is missing.')
    expect(screen.getAllByRole('listitem')).toHaveLength(3)
    expect(screen.getByText('docker run example')).toBeTruthy()
    expect(screen.getByText('npm run helper:dev')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Copy Docker command' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Copy source command' })).toBeTruthy()
    expect(screen.getByText('Restart k8scnvs with this command, then come back to this page.')).toBeTruthy()
  })

  it('puts the chosen still behind the description and shows it once it has loaded', () => {
    renderSetup()
    const picture = document.querySelector('.helper-guide-about img')!
    expect(picture.getAttribute('alt')).toBe('')
    expect(picture.getAttribute('src')).toContain('welcome/still/helm-100-wide-1920.avif')

    fireEvent.load(picture)

    expect(picture.parentElement!.classList.contains('is-loaded')).toBe(true)
  })

  it('checks again on request and says when the helper still does not answer', async () => {
    const onCheckAgain = vi.fn().mockRejectedValue(new Error('unavailable'))
    renderSetup(onCheckAgain)

    await clickCheckAgain()

    expect(onCheckAgain).toHaveBeenCalledTimes(1)
    expect(screen.getByText('The helper is still not answering.')).toBeTruthy()
  })

  it('ignores a second request while a check is running', async () => {
    const onCheckAgain = vi.fn(() => new Promise<void>(() => {}))
    renderSetup(onCheckAgain)

    await clickCheckAgain()
    await clickCheckAgain()

    expect(onCheckAgain).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Checking…')).toBeTruthy()
  })
})
