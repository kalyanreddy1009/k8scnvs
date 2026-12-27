// SPDX-License-Identifier: AGPL-3.0-only

/** A file's name. When there is little room its folder is cut short first, because the end tells files apart. */
export function FileName({ name }: { name: string }) {
  const cut = name.lastIndexOf('/') + 1
  if (cut === 0) return <span title={name}>{name}</span>
  return (
    <span className="file-name" title={name}>
      <span className="visually-hidden">{name}</span>
      <span className="file-folder" aria-hidden="true">{name.slice(0, cut)}</span>
      <span className="file-base" aria-hidden="true">{name.slice(cut)}</span>
    </span>
  )
}
