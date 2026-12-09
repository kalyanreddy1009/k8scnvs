// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'
import { version } from '../../package.json'

const repositoryUrl = 'https://github.com/kalyanreddy1009/k8scnvs'
const commercialLicenceUrl = `${repositoryUrl}/blob/main/COMMERCIAL-LICENSE.md`
const thirdPartyNoticesUrl = `${repositoryUrl}/blob/main/docs/THIRD_PARTY_NOTICES.md`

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
      <div className="dialog-heading">
        <div>
          <span className="eyebrow">About</span>
          <h2 id="about-dialog-title">k8scnvs</h2>
        </div>
        <button className="icon-button" type="button" onClick={onClose} aria-label="Close about k8scnvs">
          <X size={17} aria-hidden="true" />
        </button>
      </div>

      <p className="about-version">Version {version}</p>
      <p>A local-first Kubernetes architecture visualizer and learning workbench.</p>
      <p>Licensed under AGPL-3.0-only. A commercial licence is also available.</p>

      <ul className="about-links">
        <li><a href={repositoryUrl} target="_blank" rel="noopener noreferrer">Source code</a></li>
        <li><a href={commercialLicenceUrl} target="_blank" rel="noopener noreferrer">Commercial licence</a></li>
        <li><a href={thirdPartyNoticesUrl} target="_blank" rel="noopener noreferrer">Third-party notices</a></li>
      </ul>
    </dialog>
  )
}
