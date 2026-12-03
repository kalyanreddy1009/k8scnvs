# KubeCanvas design system

## 1. Product and visual contract

KubeCanvas is a **local-first Kubernetes architecture workbench**, not a dashboard or marketing site. It helps a developer or learner trace manifests into architecture with the calm precision of VS Code, Linear, Vercel, Raycast, and Figma.

- **Graph first:** the graph receives the largest area and strongest contrast. Editor, inspector, and diagnostics use quieter surfaces and hairline separators; do not turn every section into an equal-emphasis card.
- **Dense, not cramped:** target information density 8/10. Use short labels, aligned values, and progressive disclosure without hiding provenance or diagnostics.
- **Instrument, not spectacle:** visual variance 4/10, motion 2/10, asset dependence 1/10, brand fidelity 2/10. No illustrations, glassmorphism, gradients, glow, decorative shadows, or animated fake traffic.
- **Semantics before decoration:** resource category colors are stable. Never assign random node colors. Shape, icon, and words carry the same meaning as color.
- **Desktop-first, narrower-width usable:** preserve a usable graph and reachable editing, inspection, and diagnostic controls rather than shrinking the whole workbench.

The first milestone supports static `apps/v1` Deployment and `v1` Service analysis only. Its Deployment → ReplicaSet → Pods hierarchy uses `inferred` edges to explain expected controller behavior. Service `selector` edges target matching Pods; neither relationship is observed cluster evidence.

## 2. Layout, spacing, and depth

- Use a **4px base grid** with the existing `--space-1: 4px`, `--space-2: 8px`, `--space-3: 12px`, `--space-4: 16px`, and add `--space-6: 24px`. Prefer these values over arbitrary spacing.
- Desktop shell: a 56px top bar; a left project/resource explorer approximately 232px wide; a dominant flexible **centre column with the graph above a docked Monaco editor**; and collapsible bottom diagnostics. The approximately 320px inspector appears only when a resource or relationship is selected and has a visible close action, so an empty inspector never shrinks the graph. The centre receives the remaining width, and the graph remains the largest work surface above the editor.
- Separate regions with 1px borders. Canvas is darkest/most recessed in dark mode; panels use `surface`; only popovers, selected rows, and menus use `raised`. The editor uses `input`.
- Radius: `--radius-control: 6px`, `--radius-node: 8px`, `--radius-panel: 10px`; badges use 4px. Do not exceed 10px on panels.
- Overlays may use one restrained shadow in addition to a border. Graph nodes, panels, and buttons get depth from surface shifts and borders, not glow or elevation stacks.
- Use 8px between related items, 12px inside compact controls/nodes, 16px between sections, and 24px around empty-state content.

## 3. Color tokens

Dark is the default theme. These are semantic contracts; components must not introduce one-off hex values. Existing `--color-text` may alias `--color-text-primary` during migration.

```css
:root,
[data-theme="dark"] {
  color-scheme: dark;
  --color-canvas: #08090a;
  --color-surface: #111318;
  --color-raised: #191c22;
  --color-input: #0d0f13;
  --color-text-primary: #f4f5f7;
  --color-text-secondary: #9aa2af;
  --color-text-muted: #687180;
  --color-border: rgb(255 255 255 / 7%);
  --color-border-strong: rgb(255 255 255 / 16%);
  --color-accent: #7c83db;
  --color-focus: #aab2ff;

  --color-workload: #69a9ff;
  --color-network: #4cc9d8;
  --color-storage: #f59e62;
  --color-config: #e3b341;
  --color-rbac: #c39af5;
  --color-healthy: #55c98a;
  --color-warning: #e8c547;
  --color-error: #ff7b82;
}

[data-theme="light"] {
  color-scheme: light;
  --color-canvas: #f3f2ef;
  --color-surface: #ffffff;
  --color-raised: #f7f7f5;
  --color-input: #fcfcfb;
  --color-text-primary: #181b20;
  --color-text-secondary: #4f5967;
  --color-text-muted: #66707d;
  --color-border: rgb(24 27 32 / 10%);
  --color-border-strong: rgb(24 27 32 / 20%);
  --color-accent: #4f56b8;
  --color-focus: #3547c5;

  --color-workload: #2468b4;
  --color-network: #087788;
  --color-storage: #a64b12;
  --color-config: #7c5800;
  --color-rbac: #7952a8;
  --color-healthy: #18794e;
  --color-warning: #735b00;
  --color-error: #b42332;
}
```

Usage rules:

- Category tokens apply to a small icon, keyline, and kind label: workload blue, network cyan, storage orange, configuration amber, RBAC purple. Unknown kinds use neutral silver, not a generated color.
- Node and badge fills remain neutral. Do not place small text on saturated category fills.
- `text-secondary` is the default for meaningful small text. Dark-theme `text-muted` is reserved for disabled or genuinely nonessential hints; it must not carry required instructions or diagnostic meaning at 11px.
- Normal text requires 4.5:1 contrast; large text and meaningful icons/control boundaries require 3:1. Verify actual foreground/background pairs in both themes.
- Healthy/warning/error colors always appear with an icon and text. Expected resources do **not** receive a healthy green treatment.

## 4. Typography

Bundle **Geist Variable** and **JetBrains Mono Variable** through local npm font packages. No runtime font CDN. Use system fallbacks and `font-display: swap`.

```css
--font-sans: "Geist Variable", "Segoe UI", system-ui, -apple-system, sans-serif;
--font-mono: "JetBrains Mono Variable", "Cascadia Code", Consolas, monospace;
```

| Role | Size / line height | Weight and treatment |
| --- | --- | --- |
| Badges, metadata, diagnostics location | 11 / 16px | 500; secondary text; never below 11px |
| Dense labels, table/row metadata, tooltips | 12 / 18px | 400–500 |
| Controls, body, inspector values | 14 / 20px | 400; 500 for control labels |
| Panel and section title | 16 / 24px | 600; primary text |
| Dialog or major empty-state title | 20 / 28px | 600 |
| Rare product/empty-canvas headline | 28 / 36px | 600; not for panel headers |

Use Geist for UI and JetBrains Mono for YAML, resource names, `apiVersion`, namespaces, selectors, paths, and line/column locations. Use tabular numerals for counts. Weight and color establish hierarchy; avoid all-caps except short optional overlines with added letter spacing.

## 5. Kubernetes visual language

| Concept | Required representation |
| --- | --- |
| Manifest | Editor document/tab with file or document name, dirty state, YAML diagnostics, and source-derived content only. |
| Identity | Kind is prominent; name is mono; `apiVersion` and namespace are visible in the inspector. Namespaced and cluster-scoped resources must not look ambiguous. |
| Declared | Solid node outline; solid-border badge with document icon and the word **Declared**. |
| Expected | Dashed node outline; dashed badge with `◇` and the word **Expected**. Derived edges use a dashed style but show their actual relationship type (`inferred` or `selector`) and derivation details; this is not an edge-provenance field. |
| Observed | Reserved for a future explicit runtime source with source and collection time. **Do not render observed badges, health, endpoints, or live-status affordances in milestone 1.** |
| Controllers | Deployment → ReplicaSet → Pod uses static edges with relationship type `inferred` and an explanation of the expected controller behavior. They describe reconciliation semantics, not proof that a controller ran. |
| Selectors and labels | For **each matching declared or expected Pod in the Service's namespace**, create one static edge with relationship type `selector` from the Service to that Pod, never to the Deployment. Each edge retains and can expose its `matchedLabels`, such as `app=shop`. A mismatch creates a warning and no selector edge; Pods in other namespaces are not targets. |
| Traffic | No packets, moving dashes, throughput, or “live” path treatment. Milestone 1 does not establish traffic or endpoints. |
| Provenance | Repeat resource-provenance badges on resource nodes and inspector resource headings. Relationship details instead show relationship type plus `inferred` explanation or selector `matchedLabels`; do not add an edge-provenance badge or field. Color is supplementary. |
| Source location | Show document/path plus 1-based line and column where available; activating it focuses the corresponding editor range. Derived resources point to the source that implies them. |
| Last valid | On invalid YAML, retain the graph and show a warning icon with **Showing last valid graph** and **Current YAML has errors**. Do not show a success/healthy state. |

## 6. Component patterns

| Pattern | Contract |
| --- | --- |
| Icon button | 40×40px hit area, 16px icon, optional 28–32px visible button surface, 6px radius. Every icon-only action has an accessible name and tooltip. Default is quiet; hover uses `raised`; selected uses an accent keyline, not a glow. |
| Tabs | 40px hit height, 12px side padding, 14px labels. Active tab has primary text and a 2px accent underline; inactive tabs use secondary text. Keyboard focus and selection are distinct. |
| Badge | 11px text, 20px minimum height, 4px radius, 4px/6px horizontal padding. Include icon or shape plus text. Provenance badges follow section 5; status badges include severity text. |
| Resource row | 40px minimum height, 8px gaps, 16px category icon, mono resource name, optional namespace and provenance badge. Selected row uses `raised` plus a 2px inset accent keyline. Truncate with ellipsis and expose the full name on hover/focus. |
| Custom graph node | 248px default width, 12px padding, 8px radius, 1px border, neutral `surface` fill. Header contains category icon/kind and provenance; name is 14px mono; metadata is 11px. Selected state uses `border-strong` plus a 2px accent outline. Expected nodes use a dashed outline even when unselected. |
| Expected Pod contents | List each container as its own compact row with container icon and mono name. In milestone 1, show both default containers on every expected Pod rather than only a `2 containers` summary. Do not show running state. |
| Editor tab | 40px height, mono file/document label, dirty dot plus accessible `Unsaved changes` text for assistive technology, and a 40px close/switch target where present. Active editor tab aligns visually with the general tab pattern. |
| Inspector | Use sections for Identity, Source, Declared/Expected details, Labels & selectors, and Relationships as applicable. Prefer definition rows and dividers over nested cards. Empty fields say `Not declared`; do not invent defaults as observed facts. |
| Diagnostic row | Severity icon and word, concise message, then mono document/path and `line:column`. The full row is a 40px minimum target that focuses the source. Preserve enough message text to understand the problem without relying on a tooltip. |
| Empty state | Centered within the relevant region, 24px padding, one simple 20px icon, 16–20px title, 14px explanation, and at most one primary action. An empty graph contains no decorative fake resources. |
| Error state | Inline near the failed region. Invalid YAML keeps the graph visible under the last-valid banner; only an initially empty/invalid workspace uses the graph empty/error state. Never clear the editor or replace diagnostics with a generic toast alone. |
| Tooltip | 12px text, maximum 320px width, neutral `raised` surface and border. Show after roughly 400ms on hover and immediately on keyboard focus; dismiss on Escape. Essential provenance, warnings, and control names also have accessible text outside visual tooltip-only presentation. |
| Focus visible | 2px `color-focus` outline with 2px offset, never removed. Selected and focused states are distinguishable. All toolbar, panel, tab, diagnostic, and graph viewport controls are keyboard reachable. |
| Bottom diagnostics | Collapsed bar is 36–40px with severity icon, error/warning counts, and expand/collapse label. Expanded panel is resizable up to 40vh (maximum 320px), contains diagnostic rows, and restores focus sensibly when collapsed. Counts include icon and words, not red/yellow alone. |

## 7. Responsive panels and graph controls

- **≥1201px:** dock the approximately 232px left explorer around the flexible centre column. A selection opens the 320px inspector as a third column; closing it returns that width to the graph. Keep the graph above Monaco with the graph receiving the dominant area.
- **901–1200px:** use a narrower explorer and selection-only inspector. Keep the graph-above-Monaco split docked and avoid permanently squeezing the centre below a usable width.
- **681–900px:** the workspace can scroll vertically, the explorer narrows, and the inspector spans the workspace below the graph/editor rather than becoming an inaccessible overlay. The centre keeps Monaco below the graph.
- **≤680px:** the explorer and minimap are hidden for space; the inspector spans the workspace below the centre. Diagnostics and graph controls remain reachable and the page does not scroll horizontally.
- At viewports up to 800px high, increase the graph's row share and reduce Monaco's minimum height so the architecture remains readable.
- ELK uses a top-down hierarchy. Fit/Auto-layout controls live in the graph header rather than covering nodes. Fit reserves 24px at the top/sides and 80px below for the legend/minimap. The minimap is 100×54px and its inner SVG fills the container to prevent cropping.
- Panels resize with layout changes; do not animate width, height, top, or left. Overlay entrance/exit may animate transform/opacity only.

## 8. Motion and accessibility

- Standard UI transition: **150ms ease-out**, using only `transform` and `opacity`. Direct manipulation such as pan, zoom, drag, and source navigation stays immediate.
- No layout-property animation, animated edges, particles, pulses, or looping graph motion.
- Under `prefers-reduced-motion: reduce`, remove nonessential transitions and make overlay/graph state changes instant. Functionality must not depend on animation.
- Never use color alone for category, provenance, selection, or severity. Preserve text/icons and the expected dashed treatment in both themes and high-contrast/forced-color modes as far as the platform allows.
- Graph information must also be reachable through resource rows/inspector and keyboard-focusable controls; canvas-only hover information is insufficient.
