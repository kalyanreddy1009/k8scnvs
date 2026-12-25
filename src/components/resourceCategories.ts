// SPDX-License-Identifier: AGPL-3.0-only
import { Box, CircleHelp, Database, FileCode2, Network, Server, Shield } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ResourceCategory } from '../core'

export const categoryIcons: Record<ResourceCategory, LucideIcon> = {
  workload: Box,
  network: Network,
  storage: Database,
  configuration: FileCode2,
  security: Shield,
  infrastructure: Server,
  unknown: CircleHelp,
}

// The minimap paints to SVG attributes, which cannot read the CSS variables in styles/graph.css.
export const categoryColors: Record<'dark' | 'light', Record<ResourceCategory, string>> = {
  dark: {
    workload: '#6f9ff8',
    network: '#55c4d8',
    storage: '#d89b5b',
    configuration: '#d7b85c',
    security: '#b697e6',
    infrastructure: '#94a0af',
    unknown: '#7d8591',
  },
  light: {
    workload: '#2468b4',
    network: '#087788',
    storage: '#a64b12',
    configuration: '#7c5800',
    security: '#7952a8',
    infrastructure: '#5f6875',
    unknown: '#5f6875',
  },
}
