// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'
import { appVersion } from '../version'
import { BrandMark } from './BrandMark'
import { FilmPlate } from './FilmPlate'
import { docsUrl, repositoryUrl } from './links'
import { shortcuts } from './shortcuts'

const links: ReadonlyArray<{ label: string; href: string }> = [
  { label: 'Welcome page', href: `${import.meta.env.BASE_URL}welcome/` },
  { label: 'User guide', href: docsUrl('docs/USER_GUIDE.md') },
  { label: 'Release notes', href: `${repositoryUrl}/releases` },
  { label: 'Report a problem', href: `${repositoryUrl}/issues` },
  { label: 'Source code', href: repositoryUrl },
  { label: 'Commercial licence', href: docsUrl('COMMERCIAL-LICENSE.md') },
  { label: 'Third-party notices', href: docsUrl('docs/THIRD_PARTY_NOTICES.md') },
]

export function AboutDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])

  return (
    <dialog
      className="about-dialog"
      ref={dialogRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="about-dialog-title"
      onCancel={(event) => { event.preventDefault(); onClose() }}
      onClose={onClose}
    >
      <div className="about-heading">
        <div className="about-scene" onLoad={(event) => event.currentTarget.classList.add('is-loaded')}>
          <FilmPlate still="journey-036" sizes="(max-width: 552px) calc(100vw - 32px), 520px" />
        </div>
        <span className="about-mark"><BrandMark size={34} /></span>
        <div className="about-title">
          <h2 id="about-dialog-title">k8scnvs</h2>
          <p className="about-version">{appVersion ? `Version ${appVersion}` : 'Development build'}</p>
        </div>
        <button className="icon-button" type="button" onClick={onClose} aria-label="Close about k8scnvs">
          <X size={17} aria-hidden="true" />
        </button>
      </div>

      <p>See Kubernetes manifests as an interactive architecture. Edit, check, simulate and learn. Your files stay on this machine.</p>

      <h3>Keyboard</h3>
      <dl className="about-shortcuts">
        {shortcuts.map(({ keys, action }) => (
          <div key={keys}><dt><kbd>{keys}</kbd></dt><dd>{action}</dd></div>
        ))}
      </dl>

      <ul className="about-links">
        {links.map(({ label, href }) => (
          <li key={label}><a href={href} target="_blank" rel="noopener noreferrer">{label}</a></li>
        ))}
      </ul>
      <p className="about-licence">Licensed under AGPL-3.0-only. A commercial licence is also available.</p>
    </dialog>
  )
}
