// SPDX-License-Identifier: AGPL-3.0-only

/** The widths in public/welcome/still. A still is never enlarged, so no width is larger than its picture. */
const WIDTHS: Readonly<Record<string, readonly number[]>> = {
  journey: [1920, 2560],
  simulate: [1280],
  learn: [1280],
  helm: [1280],
  cluster: [1280],
  plate: [1280],
}

/** The widths a still of this shot exists in, smallest first. */
export function stillWidths(shot: string): readonly number[] {
  return WIDTHS[shot] ?? []
}
