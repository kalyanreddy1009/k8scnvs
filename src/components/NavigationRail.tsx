// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import {
  Activity,
  GraduationCap,
  Info,
  Network,
  Package,
  Server,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { AboutDialog } from './AboutDialog'

export type ProductDestination = 'architecture' | 'learning' | 'simulation' | 'helm' | 'cluster'

const destinations: Array<{
  id: ProductDestination
  label: string
  icon: LucideIcon
}> = [
  { id: 'architecture', label: 'Architecture Studio', icon: Network },
  { id: 'learning', label: 'Learning Lab', icon: GraduationCap },
  { id: 'simulation', label: 'Simulation Lab', icon: Activity },
  { id: 'helm', label: 'Helm Explorer', icon: Package },
  { id: 'cluster', label: 'Cluster Explorer', icon: Server },
]

export function NavigationRail({ destination, onNavigate }: {
  destination: ProductDestination
  onNavigate: (destination: ProductDestination) => void
}) {
  const [aboutOpen, setAboutOpen] = useState(false)
  return (
    <>
      <nav className="navigation-rail" aria-label="Product navigation">
        <div className="navigation-destinations">
          {destinations.map(({ id, label, icon: Icon }) => {
            const active = id === destination
            return (
              <button
                key={label}
                className={`rail-button${active ? ' active' : ''}`}
                type="button"
                aria-label={label}
                aria-current={active ? 'page' : undefined}
                onClick={() => onNavigate(id)}
              >
                <Icon size={19} strokeWidth={1.7} aria-hidden="true" />
                <span className="rail-tooltip" aria-hidden="true">
                  {label}
                </span>
              </button>
            )
          })}
        </div>
        <button
          className="rail-button settings-button"
          type="button"
          aria-label="About k8scnvs"
          onClick={(event) => {
            // Safari does not focus a clicked button, so the dialog would have nowhere to return focus.
            event.currentTarget.focus()
            setAboutOpen(true)
          }}
        >
          <Info size={19} strokeWidth={1.7} aria-hidden="true" />
          <span className="rail-tooltip" aria-hidden="true">
            About
          </span>
        </button>
      </nav>
      <AboutDialog open={aboutOpen} onClose={() => setAboutOpen(false)} />
    </>
  )
}
