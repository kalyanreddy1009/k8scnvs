// SPDX-License-Identifier: AGPL-3.0-only

/** The product mark: a "k" drawn as a small resource graph. Keep in step with public/favicon.svg. */
export function BrandMark({ size = 24 }: { size?: number }) {
  return (
    <svg className="brand-mark" width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <g strokeLinecap="round" strokeWidth="2.2">
        <path className="brand-mark-stem" d="M5.5 3.5v17" />
        <path className="brand-mark-branch" d="M5.5 13.6 17.2 5.2M9 11.1l8.2 7.9" />
      </g>
      <circle className="brand-mark-service" cx="18" cy="4.8" r="2.7" />
      <circle className="brand-mark-workload" cx="18" cy="19.4" r="2.7" />
    </svg>
  )
}
