// SPDX-License-Identifier: AGPL-3.0-only

/** The widths in public/welcome/still. A still is never enlarged, so no width is larger than its picture. */
const WIDTHS: Readonly<Record<string, readonly number[]>> = {
  journey: [1920, 2560, 3840, 7680],
  simulate: [1920, 2560, 3840, 7680],
  learn: [1920, 2560, 3840, 7680],
  helm: [1920, 2560, 3840, 7680],
  cluster: [1920, 2560, 3840, 7680],
  plate: [1920, 2560, 3840, 7680],
}

/** The widths a still of this shot exists in, smallest first. */
export function stillWidths(shot: string): readonly number[] {
  return WIDTHS[shot] ?? []
}
