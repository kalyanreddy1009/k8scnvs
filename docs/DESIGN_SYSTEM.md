# k8scnvs design system

## 1. Product and visual contract

k8scnvs is a **local-first Kubernetes architecture workbench**, not a dashboard or marketing site. It helps a developer or learner trace manifests into architecture with calm, precise tools.

- **Graph first:** the graph receives the largest area and strongest contrast. Editor, inspector, and diagnostics use quieter surfaces and hairline separators; do not turn every section into an equal-emphasis card.
- **Dense, not cramped:** use short labels, aligned values, and progressive disclosure without hiding provenance or diagnostics.
- **Instrument, not spectacle:** no illustrations, glassmorphism, gradients, glow, decorative shadows, or animated fake traffic.
- **Semantics before decoration:** resource category colours are stable. Shape, icon, and words carry the same meaning as colour.
- **Desktop-first, narrower-width usable:** keep a usable graph and reachable editing, inspection, and diagnostic controls rather than shrinking the whole workbench.

The current build analyses many built-in kinds with different levels of support. See [Supported resources](SUPPORTED_RESOURCES.md). Deployment hierarchies use `inferred` edges to explain expected controller behaviour. Service `selector` edges target matching Pods. Neither relationship is observed cluster evidence.

## 2. Layout, spacing, and depth

The stylesheets do not define spacing tokens. Use multiples of 4px, as the existing components do.

- **Top bar:** 56px high (`.topbar` in `shell.css`).
- **Left rail:** `--rail-width` is 72px. It becomes 56px at 900px wide or less and 48px at 680px wide or less.
- **Explorer:** 240px by default. It becomes 212px at 1240px wide or less, and 200px at 900px wide or less. It collapses to 48px.
- **Inspector:** 340px by default, and 300px at 1240px wide or less. It is shown only while a resource or relationship is selected, so an empty inspector never takes width from the graph.
- **Centre column:** the graph sits above the YAML editor. The graph takes between 25% and 80% of the column height, and the split moves in steps of 4 points with the keyboard.
- **Borders:** separate regions with 1px borders. Use `--border` for hairlines and `--border-strong` for node outlines and selected controls.
- **Radius:** `--radius-control` is 6px for controls. `--radius-panel` is 10px for panels and popovers. Resource cards use 12px.
- **Depth:** use surface shifts and borders. Overlays may add `--shadow-pop`. Graph nodes use `--shadow-node`.

## 3. Colour tokens

The tokens are defined in `src/styles/tokens.css`. Dark is the default. The light theme is set by `data-theme="light"` on the root element. Components must use these tokens rather than one-off hex values.

```css
:root {
  --canvas: #08090a;
  --surface: #111318;
  --surface-raised: #191c22;
  --surface-hover: #20242c;
  --editor: #0d0f12;
  --text: #f4f5f7;
  --text-soft: #d9dde3;
  --secondary: #9aa2af;
  --muted: #8792a3;
  --border: rgba(255, 255, 255, 0.07);
  --border-strong: rgba(255, 255, 255, 0.13);
  --selection: #879be0;
  --selection-soft: rgba(113, 132, 204, 0.16);
  --error: #e78383;
  --warning: #d7b85c;
  --info: #7fa8d8;
  --added: #5fb48d;
  --minimap-mask: rgba(8, 9, 10, 0.72);
  --minimap-background: #111318;
  --graph-dot: #30353e;
  --tint: 18%;
  --mark-service: #55c4d8;
  --mark-workload: #6f9ff8;
}

:root[data-theme="light"] {
  --canvas: #eeefec;
  --surface: #f7f7f4;
  --surface-raised: #ffffff;
  --surface-hover: #eceeea;
  --editor: #fafaf8;
  --text: #24272c;
  --text-soft: #373c44;
  --secondary: #5f6875;
  --muted: #68717d;
  --border: rgba(20, 25, 32, 0.11);
  --border-strong: rgba(20, 25, 32, 0.2);
  --selection: #536bb5;
  --selection-soft: rgba(83, 107, 181, 0.12);
  --error: #b54343;
  --warning: #866313;
  --info: #426d9e;
  --added: #2c7a56;
  --minimap-mask: rgba(247, 247, 244, 0.72);
  --minimap-background: #f7f7f4;
  --graph-dot: #c9ccc7;
  --tint: 12%;
  --mark-service: #0b8ea2;
  --mark-workload: #2468b4;
}
```

Other tokens in the same file:

- Shadows: `--shadow-node` and `--shadow-pop`. Each has a light and a dark value.
- Radius: `--radius-control` (6px) and `--radius-panel` (10px).
- Motion: `--ease-out` is `cubic-bezier(0.2, 0.8, 0.2, 1)`.
- Fonts: `--font-sans` and `--font-mono` (see section 4).

Usage rules:

- Category colours are set per category in `graph.css` with a `--category` variable. They are not part of `tokens.css`. Use them for the icon tile, the keyline, and the kind label on a resource card. Unknown kinds use the neutral colour.
- Keep small text on neutral surfaces. Do not place small text on saturated category fills.
- `--secondary` is the default for meaningful small text. `--muted` is for hints and disabled text. Do not use `--muted` for required instructions.
- Normal text needs a 4.5:1 contrast ratio. Large text and meaningful icons or control boundaries need 3:1. Check the real foreground and background pairs in both themes.
- Errors, warnings, and healthy states always appear with an icon or a word as well as colour.

## 4. Typography

The fonts are bundled. No runtime font CDN is used.

```css
--font-sans: "Geist Variable", "Geist", "Segoe UI", system-ui, sans-serif;
--font-mono: "JetBrains Mono Variable", "JetBrains Mono", "Cascadia Code", monospace;
```

The stylesheets use a small set of sizes. Most UI text is 12px. Badges and metadata are 11px. Controls and headings are 13px to 20px.

| Use | Size | Notes |
| --- | --- | --- |
| Badges, metadata, diagnostic locations | 11px | Secondary text. Never smaller than 11px. |
| Buttons, menus, labels, and most UI text | 12px | The default size for controls. |
| Panel headings | 13px to 16px | Weight carries the hierarchy. |
| Dialog titles | 20px | |

Use Geist for interface text. Use JetBrains Mono for YAML, resource names, `apiVersion`, namespaces, selectors, paths, and line and column locations. Avoid all-caps text, except short labels.

## 5. Kubernetes visual language

| Concept | Representation |
| --- | --- |
| Declared | A resource from your YAML. The card has a solid border and no badge. |
| Expected | A resource derived from configuration, such as a ReplicaSet or a Pod. The card has a dashed border and an **expected** badge. |
| Observed | A resource read from a cluster you selected. The card has a dotted border. Observed state is never shown for declared-only resources. |
| Missing | A target that the project does not contain. The card has a red dashed border and says `not found in this project`. |
| Controllers | Deployment, ReplicaSet and Pod links use `inferred` edges. They describe reconciliation, not proof that a controller ran. |
| Selectors | Each matching declared or expected Pod in the Service's namespace gets one `selector` edge from the Service. A mismatch gets a warning and no edge. |
| Pod template references | ConfigMaps, Secrets, PersistentVolumeClaims and ServiceAccounts get `explicit` edges from the workload. A missing target gets a warning, unless the reference is `optional`. |
| Traffic | The diagram does not draw traffic, throughput or live paths from declared configuration. Measured traffic appears only in the telemetry panel. |
| Provenance | The resource card shows its provenance. Relationship details show the relationship type and its explanation or matched labels. |
| Source location | Show the file and the line where available. Activating it focuses the source in the editor. |
| Last valid | Invalid YAML keeps the graph and shows a warning with the banner text "Showing last valid configuration". Do not show a success state. |

## 6. Component patterns

| Pattern | Contract |
| --- | --- |
| Resource card | One design for every canvas. An icon tile 36px square in the category colour, the kind, the name in mono type, a line with the namespace and replica count, a short description, and the containers with their images. The card is 12px rounded with 12px padding. Selected cards use a stronger border. |
| Menu | A button with a label, an icon and a chevron. It opens a list of items with icons, optional hints, section headings and notes. Arrow keys move through items. Choosing an item, pressing Escape, or clicking elsewhere closes it. The Import and Export menus use it. |
| Icon button | At least 40px square, with a 6px radius. Every icon-only control has an accessible name and a title. |
| Button | Inline flex, 12px text, 0 12px padding. Primary, secondary and compact variants. |
| Status bar | The bottom bar shows **What changed** after an edit. It is a live region with a dismiss button labelled **Dismiss what changed**. |
| Diagnostics bar | Shows the **Diagnostics** heading, the error and warning counts, and the declared, expected and relationship counts. It expands and collapses from the bar. |
| Editor position control | Three icon buttons in the graph toolbar: below, beside, and **Diagram only**. The active one is marked pressed. |
| Resize bar | Drag to resize, or use the arrow keys, Home and End. Double-click resets. |
| Dialog | Modal, with a title, a close button labelled with its name, and focus returned to the opener when it closes. |
| Focus | A visible outline on buttons, links, inputs, selects and summaries when focused with the keyboard. Do not remove it. |
| Empty state | Centred in its region, with a short title, one explanation and at most one primary action. Do not show decorative resources. |

## 7. Responsive layout

The breakpoints are in `src/styles/responsive.css`.

- **1240px wide or less:** the explorer and inspector narrow, and the search button drops its shortcut text.
- **900px wide or less:** the rail shows icons only, and the top bar shows icons only. The page scrolls, with the diagram, the editor and the details one below the other. The editor position control and the resize bar are hidden, and the editor is stacked below the diagram.
- **680px wide or less:** the rail narrows further, the explorer opens from a button in the top bar as a drawer, and the persistence status moves under the project name.
- Panels resize with the layout. Do not animate width, height, top, or left. Overlays may animate `transform` and `opacity` only.

## 8. Motion and accessibility

- Standard transitions run for 120 to 160 ms with the `--ease-out` curve. Only `transform` and `opacity` animate for panels and menus.
- Direct manipulation such as pan, zoom, drag and source navigation is immediate.
- No animated edges, particles, pulses or looping graph motion.
- With `prefers-reduced-motion: reduce`, transitions are effectively removed. Functionality must not depend on animation.
- With `prefers-contrast: more`, muted text and borders become stronger. With `prefers-reduced-transparency: reduce`, translucent surfaces are made opaque.
- Never use colour alone for category, provenance, selection or severity. Keep the text, the icons and the dashed or dotted borders.
- Graph information must also be reachable from the resource list and the inspector, with keyboard-focusable controls. Canvas-only hover information is not enough.

## 9. Welcome page

The page at `/welcome/` introduces k8scnvs to a new visitor. It has its own HTML file (`welcome/index.html`), its own styles (`src/welcome/welcome.css`) and no React. It shares the colour and type tokens with the app and is always dark, like its pictures.

- **One idea:** a rendered story of one YAML file becoming a working system, tied to the scroll position. Everything around it stays quiet.
- **Words are real text** in the HTML. They scroll normally over the picture, so they can be selected, searched and read without JavaScript.
- **Claims must be true.** Every sentence matches something documented in the [user guide](USER_GUIDE.md). No invented numbers, customers or quotes.
- **Still pictures** replace the moving ones for reduced motion, for data saving, without JavaScript, and when the pictures cannot load. The styles are in `src/welcome/still.css`.
- **The picture follows the page** and comes to rest on one sharp frame. Nothing plays by itself.
- **Nothing is cut off.** Wide screens show the whole 16:9 picture, as large as it fits, with faded edges. Phones have their own tall version.
- **How the pictures are made** is described in [scripts/media/welcome](../scripts/media/welcome/README.md).
