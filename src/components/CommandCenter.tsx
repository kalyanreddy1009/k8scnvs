// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useMemo, useState } from 'react'
import { selectDisplayedGraph, useWorkspaceStore } from '../store/workspace'
import { CommandPalette } from './CommandPalette'
import type { Command } from './commandSearch'
import type { CommandContext } from './paletteCommands'

type BuildCommands = (context: CommandContext) => Command[]

const LOADING_NOTICE_DELAY_MS = 200

const NOTICES = {
  waiting: '',
  slow: 'Loading…',
  failed: 'Search could not load. Reload the page and try again.',
}

interface CommandCenterProps extends Omit<CommandContext, 'nodes'> {
  open: boolean
  onClose: () => void
}

/**
 * The search box over everything the app can do. The box is always ready, so it takes the keyboard at once
 * and nothing typed ends up in the YAML editor. The list itself loads the first time it is needed.
 */
export function CommandCenter({
  open, onClose, destination, onNavigate, onOpenLesson, onToggleTheme, onBrowseExamples, onShowProblems, topBar,
}: CommandCenterProps) {
  const { nodes } = useWorkspaceStore(selectDisplayedGraph)
  const [build, setBuild] = useState<BuildCommands | null>(null)
  const [load, setLoad] = useState<keyof typeof NOTICES>('waiting')

  useEffect(() => {
    if (!open || build) return
    let current = true
    // Said only when it takes a moment. Text that arrives later is also what screen readers announce.
    const timer = window.setTimeout(() => setLoad('slow'), LOADING_NOTICE_DELAY_MS)
    import('./paletteCommands').then(({ buildCommands }) => {
      if (current) setBuild(() => buildCommands)
    }, () => {
      window.clearTimeout(timer)
      if (current) setLoad('failed')
    })
    return () => {
      current = false
      window.clearTimeout(timer)
      setLoad('waiting')
    }
  }, [open, build])

  const commands = useMemo(
    () => open && build
      ? build({ nodes, destination, onNavigate, onOpenLesson, onToggleTheme, onBrowseExamples, onShowProblems, topBar })
      : [],
    [open, build, nodes, destination, onNavigate, onOpenLesson, onToggleTheme, onBrowseExamples, onShowProblems, topBar],
  )

  return <CommandPalette open={open} commands={commands} notice={build ? undefined : NOTICES[load]} onClose={onClose} />
}
