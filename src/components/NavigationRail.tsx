// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { Info } from 'lucide-react'
import { AboutDialog } from './AboutDialog'
import { destinations } from './destinations'
import type { ProductDestination } from './destinations'

export function NavigationRail({ destination, onNavigate }: {
  destination: ProductDestination
  onNavigate: (destination: ProductDestination) => void
}) {
  const [aboutOpen, setAboutOpen] = useState(false)
  return (
    <>
      <nav className="navigation-rail" aria-label="Product navigation">
        <div className="navigation-destinations">
          {destinations.map(({ id, label, short, icon: Icon }) => {
            const active = id === destination
            return (
              <button
                key={id}
                className={`rail-button${active ? ' active' : ''}`}
                type="button"
                aria-label={label}
                title={label}
                aria-current={active ? 'page' : undefined}
                onClick={() => onNavigate(id)}
              >
                <Icon size={19} strokeWidth={1.7} aria-hidden="true" />
                <span className="rail-label">{short}</span>
              </button>
            )
          })}
        </div>
        <button
          className="rail-button settings-button"
          type="button"
          aria-label="About k8scnvs"
          title="About k8scnvs"
          onClick={(event) => {
            // Safari does not focus a clicked button, so the dialog would have nowhere to return focus.
            event.currentTarget.focus()
            setAboutOpen(true)
          }}
        >
          <Info size={19} strokeWidth={1.7} aria-hidden="true" />
          <span className="rail-label">About</span>
        </button>
      </nav>
      <AboutDialog open={aboutOpen} onClose={() => setAboutOpen(false)} />
    </>
  )
}
