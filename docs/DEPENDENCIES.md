# Runtime dependency decisions

Only dependencies explicitly approved for M2 may be added. Any further runtime dependency requires user approval.

## fflate — added in task 5

- **Installed:** `fflate@0.8.3`.
- **Licence:** MIT, verified in `node_modules/fflate/LICENSE` (copyright 2026 Arjun Barrett).
- **Purpose:** streaming ZIP decompression with actual output, ratio, path, and entry limits. Archive-declared sizes are not used for enforcement.
- **Measured production cost:** `dist/assets/archives-N0GOlbXV.js`, **9,936 raw bytes / 4,471 gzip bytes**, using zlib gzip level 9. The chunk also contains KubeCanvas ingestion validation, so this is the complete lazy ingestion cost rather than a claim about fflate alone.
- **Initial-entry impact:** the archive chunk has `initial: false`; it is loaded only for folder/ZIP import. Initial entry JavaScript at this measurement was 6,306,795 raw bytes / 1,708,745 gzip bytes, compared with the pre-M2 baseline of 6,280,893 / 1,702,160. This entry difference includes earlier M2 features and is not attributed to fflate.
- **Evidence:** `docs/m2-task5.json`, generated after `npm run build -- --logLevel error` with `node scripts/measure-m2.mjs --output docs/m2-task5.json`.

## ajv — approved but not yet added

Task 6 will record its installed version, MIT licence, isolated lazy-chunk cost, and schema asset cost before acceptance.

## Advisory note

After adding fflate, `npm audit` reported two moderate advisories in `dompurify <3.4.18`, reached through the existing `monaco-editor@0.58.0` dependency. The suggested forced fix installs `monaco-editor@0.53.0`, a breaking downgrade, and was not applied. KubeCanvas does not render Secret or manifest content as HTML. This remains a tracked dependency risk, not a claim of zero vulnerabilities.
