import {
  Activity,
  FolderClosed,
  GraduationCap,
  LayoutDashboard,
  Network,
  Package,
  Server,
  Settings,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

const plannedTitle = 'Planned — not available in this milestone'

const destinations: Array<{
  label: string
  icon: LucideIcon
  active?: boolean
}> = [
  { label: 'Overview', icon: LayoutDashboard },
  { label: 'Architecture Studio', icon: Network, active: true },
  { label: 'Learning Lab', icon: GraduationCap },
  { label: 'Simulation Lab', icon: Activity },
  { label: 'Helm Explorer', icon: Package },
  { label: 'Cluster Explorer', icon: Server },
  { label: 'Saved Projects', icon: FolderClosed },
]

export function NavigationRail() {
  return (
    <nav className="navigation-rail" aria-label="Product navigation">
      <div className="navigation-destinations">
        {destinations.map(({ label, icon: Icon, active }) => (
          <button
            key={label}
            className={`rail-button${active ? ' active' : ''}`}
            type="button"
            aria-label={label}
            aria-current={active ? 'page' : undefined}
            disabled={!active}
            title={active ? label : plannedTitle}
          >
            <Icon size={19} strokeWidth={1.7} aria-hidden="true" />
            <span className="rail-tooltip" aria-hidden="true">
              {label}
            </span>
          </button>
        ))}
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
    </nav>
  )
}
