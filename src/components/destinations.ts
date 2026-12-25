// SPDX-License-Identifier: AGPL-3.0-only
import { Activity, GraduationCap, Network, Package, Server } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

export type ProductDestination = 'architecture' | 'learning' | 'simulation' | 'helm' | 'cluster'

export const destinations: ReadonlyArray<{
  id: ProductDestination
  /** The page's full name. It contains the short one, so what is read aloud matches what is seen. */
  label: string
  short: string
  icon: LucideIcon
}> = [
  { id: 'architecture', label: 'Architecture Studio', short: 'Studio', icon: Network },
  { id: 'learning', label: 'Learning Lab', short: 'Learning', icon: GraduationCap },
  { id: 'simulation', label: 'Simulation Lab', short: 'Simulation', icon: Activity },
  { id: 'helm', label: 'Helm Explorer', short: 'Helm', icon: Package },
  { id: 'cluster', label: 'Cluster Explorer', short: 'Cluster', icon: Server },
]
