// SPDX-License-Identifier: AGPL-3.0-only
import { useId } from 'react'

/** The product mark: one tall card linked to two small ones, which together make a K. Keep in step with public/favicon.svg. */
export function BrandMark({ size = 24 }: { size?: number }) {
  return (
    <svg className="brand-mark" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      <path className="brand-links" d="M25 32H34L49 11.5M34 32 49 52.5" />
      <path className="brand-ink" d="M7 2H25V62H7ZM46 2H58V20H46ZM46 44H58V62H46Z" />
      <path className="brand-lit" d="M7 2h3.2v60H7Z" />
    </svg>
  )
}

const CARD = 'M501.36 -34H1215.5V134H501.36Z'

/** The name as drawn letters: K8S on the ground, CNVS cut out of a card, so whatever lies behind shows through. */
export function BrandWordmark() {
  const cutout = useId()
  return (
    <svg className="brand-word" viewBox="0 -34 1215.5 168" role="img" aria-label="k8scnvs">
      <mask id={cutout} maskUnits="userSpaceOnUse" x="501.36" y="-34" width="714.14" height="168">
        <path fill="#fff" d={CARD} />
        <path d="M875.01 0L940.47 100L947.57 100L1013.03 0L1001.68 0L944.02 88.08L886.36 0Z" />
        <path
          fill="none"
          stroke="#000"
          strokeWidth="9.5"
          d="M660.28 4.75H594.36A45.25 45.25 0 0 0 594.36 95.25H660.28M717.03 100V50A45.25 45.25 0 0 1 762.28 4.75H784.5A45.25 45.25 0 0 1 829.75 50V100M1172.5 4.75H1078.91A22.62 22.62 0 0 0 1078.91 50H1145.12A22.62 22.62 0 0 1 1145.12 95.25H1051.54"
        />
      </mask>
      <path className="brand-ink" d="M0 0L9.5 0L9.5 100L0 100ZM9.5 45.25L42.84 45.25L42.84 54.75L9.5 54.75ZM114.57 0L50.56 50L114.57 100L99.14 100L35.12 50L99.14 0Z" />
      <path
        className="brand-stroke"
        d="M186.78 4.75H258.02A22.62 22.62 0 0 1 258.02 50H186.78A22.62 22.62 0 0 1 186.78 4.75ZM186.78 50H258.02A22.62 22.62 0 0 1 258.02 95.25H186.78A22.62 22.62 0 0 1 186.78 50ZM458.36 4.75H364.77A22.62 22.62 0 0 0 364.77 50H430.98A22.62 22.62 0 0 1 430.98 95.25H337.4"
      />
      <path className="brand-ink" mask={`url(#${cutout})`} d={CARD} />
      <path className="brand-lit" d="M501.36 -34h8v168h-8Z" />
    </svg>
  )
}
