// SPDX-License-Identifier: AGPL-3.0-only
import { Box } from 'lucide-react'
import { describe, expect, it, vi } from 'vitest'
import { searchCommands, type Command, type CommandGroup } from './commandSearch'

function command(id: string, title: string, group: CommandGroup = 'Actions', extra: Partial<Command> = {}): Command {
  return { id, title, group, icon: Box, run: vi.fn(), ...extra }
}

const ids = (commands: Command[]) => commands.map((item) => item.id)

describe('searchCommands', () => {
  it('returns common groups first for an empty query and leaves out examples and lessons', () => {
    const commands = [
      command('res', 'web', 'Resources'),
      command('lesson', 'Probes', 'Lessons'),
      command('view', 'Network view', 'Graph views'),
      command('act2', 'Export', 'Actions'),
      command('example', 'Boutique', 'Examples'),
      command('page', 'Architecture', 'Go to'),
      command('act1', 'Import', 'Actions'),
    ]

    expect(ids(searchCommands(commands, '   '))).toEqual(['page', 'act2', 'act1', 'view', 'res'])
  })

  it('limits the total, to 50 by default', () => {
    const commands = Array.from({ length: 60 }, (_, index) => command(`c${index}`, `Item ${index}`))

    expect(searchCommands(commands, '')).toHaveLength(50)
    expect(searchCommands(commands, 'item')).toHaveLength(50)
    expect(ids(searchCommands(commands, 'item', 2))).toEqual(['c0', 'c1'])
  })

  it('ranks title prefix, then word prefix, then title contains, then other fields', () => {
    const commands = [
      command('other', 'Deployment', 'Resources', { keywords: 'port' }),
      command('contains', 'Import files'),
      command('word', 'Open port map'),
      command('prefix', 'Ports'),
    ]

    expect(ids(searchCommands(commands, 'PORT'))).toEqual(['prefix', 'word', 'contains', 'other'])
  })

  it('treats a word after punctuation as a word start and keeps input order on ties', () => {
    const commands = [
      command('mid', 'subsystem'),
      command('first', 'kube-system'),
      command('second', 'file system'),
    ]

    expect(ids(searchCommands(commands, 'system'))).toEqual(['first', 'second', 'mid'])
  })

  it('requires every word to match somewhere in title, detail, keywords or group', () => {
    const commands = [
      command('hit', 'web', 'Resources', { detail: 'Deployment · boutique', keywords: 'frontend' }),
      command('miss', 'web', 'Resources', { detail: 'Service · boutique' }),
    ]

    expect(ids(searchCommands(commands, 'web deploy  resources front'))).toEqual(['hit'])
    expect(searchCommands(commands, 'web nothing')).toEqual([])
  })

  it('ranks titles holding every word above matches in other fields', () => {
    const commands = [
      command('other', 'Overview', 'Graph views', { keywords: 'dependency graph' }),
      command('title', 'Dependency graph', 'Graph views'),
    ]

    expect(ids(searchCommands(commands, 'graph depend'))).toEqual(['title', 'other'])
  })

  it('finds examples and lessons once something is typed and does not mutate the input', () => {
    const commands = [command('lesson', 'Probes', 'Lessons'), command('a', 'Apply probe')]

    expect(ids(searchCommands(commands, 'probe'))).toEqual(['lesson', 'a'])
    expect(ids(commands)).toEqual(['lesson', 'a'])
  })
})
