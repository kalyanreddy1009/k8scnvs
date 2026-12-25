// SPDX-License-Identifier: AGPL-3.0-only
import { Maximize, PanelBottom, PanelRight } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { EditorPlacement } from '../store/workbenchLayout'

export const placements: Array<{ id: EditorPlacement; label: string; icon: LucideIcon }> = [
  { id: 'below', label: 'Editor below the diagram', icon: PanelBottom },
  { id: 'beside', label: 'Editor beside the diagram', icon: PanelRight },
  { id: 'hidden', label: 'Diagram only', icon: Maximize },
]
