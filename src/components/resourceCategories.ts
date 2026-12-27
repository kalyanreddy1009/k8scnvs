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
    workload: '#8fb0dc',
    network: '#7fc0bf',
    storage: '#d3a274',
    configuration: '#cfba7a',
    security: '#b3a1d6',
    infrastructure: '#94a0af',
    unknown: '#7d8591',
  },
  light: {
    workload: '#2f619c',
    network: '#1f6f70',
    storage: '#9a4c1c',
    configuration: '#755a0c',
    security: '#6d539c',
    infrastructure: '#5f6875',
    unknown: '#5f6875',
  },
}
