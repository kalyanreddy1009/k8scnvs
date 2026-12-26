// SPDX-License-Identifier: AGPL-3.0-only
import { stillWidths } from '../welcome/stillWidths'

/** The stills that scripts/media/welcome/pack.py writes to public/welcome/still. */
export type FilmStill =
  | 'journey-000' | 'journey-017' | 'journey-036' | 'journey-050' | 'journey-070' | 'journey-088' | 'journey-100'
  | 'simulate-100' | 'learn-100' | 'helm-100' | 'cluster-100'
  | 'plate-000' | 'plate-050' | 'plate-100'

/**
 * A still from the film on the welcome page, as scenery behind a quiet part of the app. It says nothing that the
 * words beside it do not say, so assistive technology skips it.
 */
export function FilmPlate({ still, sizes = '100vw', className = '' }: { still: FilmStill; sizes?: string; className?: string }) {
  const widths = stillWidths(still.split('-')[0]!)
  const url = (width: number) => `${import.meta.env.BASE_URL}welcome/still/${still}-wide-${width}.avif`
  return (
    <img
      className={`film-plate ${className}`.trimEnd()}
      src={url(widths[0]!)}
      srcSet={widths.length > 1 ? widths.map((width) => `${url(width)} ${width}w`).join(', ') : undefined}
      sizes={widths.length > 1 ? sizes : undefined}
      alt=""
      decoding="async"
      loading="lazy"
      draggable={false}
    />
  )
}
