// SPDX-License-Identifier: AGPL-3.0-only
import type { LucideIcon } from 'lucide-react'

export type CommandGroup = 'Resources' | 'Go to' | 'Graph views' | 'Actions' | 'Examples' | 'Lessons'

export interface Command {
  id: string
  title: string
  group: CommandGroup
  detail?: string
  keywords?: string
  icon: LucideIcon
  shortcut?: string
  disabled?: boolean
  run: () => void
}

const DEFAULT_LIMIT = 50
const UNTYPED_GROUPS: readonly CommandGroup[] = ['Go to', 'Actions', 'Graph views', 'Resources']
const RANK = { titlePrefix: 0, wordPrefix: 1, titleContains: 2, otherFields: 3 } as const
const WORD_CHARACTER = /[\p{L}\p{N}]/u

function startsAWord(text: string, phrase: string): boolean {
  for (let at = text.indexOf(phrase); at !== -1; at = text.indexOf(phrase, at + 1)) {
    if (at === 0 || !WORD_CHARACTER.test(text[at - 1])) return true
  }
  return false
}

function rank(title: string, phrase: string, words: string[]): number {
  if (title.startsWith(phrase)) return RANK.titlePrefix
  if (startsAWord(title, phrase)) return RANK.wordPrefix
  if (words.every((word) => title.includes(word))) return RANK.titleContains
  return RANK.otherFields
}

function matches(command: Command, words: string[]): boolean {
  const fields = [command.title, command.detail, command.keywords, command.group].join('\n').toLowerCase()
  return words.every((word) => fields.includes(word))
}

export function searchCommands(commands: Command[], query: string, limit: number = DEFAULT_LIMIT): Command[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) {
    return UNTYPED_GROUPS.flatMap((group) => commands.filter((command) => command.group === group)).slice(0, limit)
  }

  const phrase = words.join(' ')
  return commands
    .filter((command) => matches(command, words))
    .map((command) => ({ command, rank: rank(command.title.toLowerCase(), phrase, words) }))
    .sort((left, right) => left.rank - right.rank)
    .slice(0, limit)
    .map((entry) => entry.command)
}
