import { useState } from 'react'
import {
  Activity,
  FolderClosed,
  GraduationCap,
  Info,
  LayoutDashboard,
  Network,
  Package,
  Server,
  Settings,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { AboutDialog } from './AboutDialog'

export type ProductDestination = 'architecture' | 'learning' | 'simulation' | 'helm' | 'cluster'

const plannedTitle = 'Planned — not available in this milestone'

const destinations: Array<{
  id?: ProductDestination
  label: string
  icon: LucideIcon
}> = [
  { label: 'Overview', icon: LayoutDashboard },
  { id: 'architecture', label: 'Architecture Studio', icon: Network },
  { id: 'learning', label: 'Learning Lab', icon: GraduationCap },
  { id: 'simulation', label: 'Simulation Lab', icon: Activity },
  { id: 'helm', label: 'Helm Explorer', icon: Package },
  { id: 'cluster', label: 'Cluster Explorer', icon: Server },
  { label: 'Saved Projects', icon: FolderClosed },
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
                disabled={!id}
                title={id ? label : plannedTitle}
                onClick={id ? () => onNavigate(id) : undefined}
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
          aria-label="Settings"
          disabled
          title={plannedTitle}
        >
          <Settings size={19} strokeWidth={1.7} aria-hidden="true" />
          <span className="rail-tooltip" aria-hidden="true">
            Settings
          </span>
        </button>
        <button
          className="rail-button"
          type="button"
          aria-label="About k8scnvs"
          title="About k8scnvs"
          onClick={() => setAboutOpen(true)}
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
