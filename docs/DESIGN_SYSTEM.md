# k8scnvs design system

## 1. Product and visual contract

k8scnvs is a **local-first Kubernetes architecture workbench**, not a dashboard or marketing site. It helps a developer or learner trace manifests into architecture with calm, precise tools.

- **Graph first:** the graph receives the largest area and strongest contrast. Editor, inspector, and diagnostics use quieter surfaces and hairline separators; do not turn every section into an equal-emphasis card.
- **Dense, not cramped:** use short labels, aligned values, and progressive disclosure without hiding provenance or diagnostics.
- **Instrument, not spectacle:** atmosphere appears in a few places only, as described in section 3. Glass is for things that float. No decorative shadows, and no animated fake traffic.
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

Dark surfaces are a cool near-black. The theme colour is a pale steel, the steel of the slabs and mist in the welcome film. The main action and the selection use it (`--action` and `--selection`). In the light theme the same roles are a deep steel blue. `--selection` is a little darker than `--action` there, because it also colours small text. Plain links use the muted text colour, and selector links use the Network colour. A selected link takes the text colour and a thicker line. Links on a chosen path take the selection colour. Errors, warnings and healthy states keep their own colours. The logo keeps its own cyan, the only place the bright cyan appears: `--brand-accent` is `#8fe6f2` on dark and `#0e7f94` on light.

```css
:root {
  --font-sans: "Geist Variable", "Geist", "Segoe UI", system-ui, sans-serif;
  --font-mono: "JetBrains Mono Variable", "JetBrains Mono", "Cascadia Code", monospace;
  --canvas: #090c0e;
  --surface: #10151a;
  --surface-raised: #192025;
  --surface-hover: #222b31;
  --editor: #0b0f12;
  --text: #f3f1ec;
  --text-soft: #d6dbdb;
  --secondary: #a0a9ac;
  --muted: #919b9f;
  --border: rgba(226, 244, 248, 0.075);
  --border-strong: rgba(226, 244, 248, 0.14);
  --selection: #a9cbd8;
  --selection-soft: rgba(169, 203, 216, 0.13);
  /* The main button, in the steel of the slabs and mist in the welcome film. */
  --action: #a9cbd8;
  --action-hover: #c6dde6;
  --action-text: #0a161b;
  /* Panes that float over the diagram, and only those. */
  --glass: rgba(15, 19, 22, 0.62);
  --glass-edge: rgba(226, 244, 248, 0.2);
  --glass-blur: blur(20px) saturate(140%);
  --error: #e78383;
  --warning: #d7b85c;
  --info: #7fa8d8;
  --added: #5fb48d;
  --minimap-mask: rgba(8, 11, 13, 0.72);
  --minimap-background: #10151a;
  --graph-dot: #2c363c;
  --radius-control: 6px;
  --radius-panel: 10px;
  --shadow-node: 0 1px 2px rgb(0 0 0 / 30%), 0 4px 12px rgb(0 0 0 / 18%);
  --shadow-pop: 0 2px 6px rgb(0 0 0 / 24%), 0 16px 40px rgb(0 0 0 / 38%);
  --tint: 18%;
  --rail-width: 72px;
  --brand-accent: #8fe6f2;
  --ease-out: cubic-bezier(0.2, 0.8, 0.2, 1);
}

:root[data-theme="light"] {
  --canvas: #edf1f1;
  --surface: #f6f9f9;
  --surface-raised: #ffffff;
  --surface-hover: #e7eded;
  --editor: #f9fbfb;
  --text: #1f272b;
  --text-soft: #333c42;
  --secondary: #525c62;
  --muted: #5b666c;
  --border: rgba(14, 40, 48, 0.12);
  --border-strong: rgba(14, 40, 48, 0.21);
  --selection: #355f71;
  --selection-soft: rgba(53, 95, 113, 0.1);
  --action: #355f71;
  --action-hover: #2b4f5f;
  --action-text: #ffffff;
  --glass: rgba(249, 251, 251, 0.7);
  --glass-edge: rgba(255, 255, 255, 0.9);
  --error: #b54343;
  --warning: #866313;
  --info: #426d9e;
  --added: #297451;
  --minimap-mask: rgba(246, 249, 249, 0.72);
  --minimap-background: #f6f9f9;
  --graph-dot: #c3cbcb;
  --shadow-node: 0 1px 2px rgb(20 25 32 / 8%), 0 4px 12px rgb(20 25 32 / 6%);
  --shadow-pop: 0 2px 6px rgb(20 25 32 / 10%), 0 16px 40px rgb(20 25 32 / 18%);
  --tint: 12%;
  --brand-accent: #0e7f94;
}
```

Other tokens in the same file:

- Shadows: `--shadow-node` and `--shadow-pop`. Each has a light and a dark value.
- Radius: `--radius-control` (6px) and `--radius-panel` (10px).
- Motion: `--ease-out` is `cubic-bezier(0.2, 0.8, 0.2, 1)`.
- Fonts: `--font-sans` and `--font-mono` (see section 4).
- Glass: `--glass`, `--glass-edge` and `--glass-blur`. See the glass rule below.

Usage rules for the new tokens:

- **Action:** `--action` with `--action-text` is the one main button on a screen. Hover uses `--action-hover`.
- **Glass** is only for things that float: menus, the command palette, the canvas toolbars and legend, and the welcome page header and panels. It is never behind the editor, the diagnostics list, the inspector or form fields. With `prefers-contrast: more` or `prefers-reduced-transparency: reduce`, glass becomes solid `--surface-raised`.
- **Atmosphere** is faint film stills, and only in these places: behind the diagram (opacity 0.11 in dark and 0.10 in light, and 0.17 and 0.13 while the project has errors), in empty and start panels, in the About header, and on the welcome page. Never behind the editor, the diagnostics list, the inspector or form fields. Text on any of these keeps 4.5:1 contrast.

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
| Resource card | One design for every canvas: a slab with a lit left edge in the category colour. An icon tile 36px square, the kind, the name in mono type, a line with the namespace and replica count, a short description, and the containers with their images. The card is 12px rounded with 12px padding. Selected cards use a stronger border. |
| Far card | Below 42% zoom, the icon and name in large type, and each link one line. |
| Project map slab | One per namespace, grouped by folder. Pressing it opens the namespace. The heading leads back. |
| Path light | After a card is chosen, light runs three times along its path, showing the direction of the relationship, not traffic. Off with reduced motion. |
| Menu | A button with a label, an icon and a chevron. It opens a list of items with icons, optional hints, section headings and notes. Arrow keys move through items. Choosing an item, pressing Escape, or clicking elsewhere closes it. The Import and Export menus use it. |
| Icon button | At least 40px square, with a 6px radius. Every icon-only control has an accessible name and a title. |
| Button | Inline flex, 12px text, 0 12px padding. Primary, secondary and compact variants. |
| Status bar | The bottom bar shows **What changed** after an edit. It is a live region with a dismiss button labelled **Dismiss what changed**. |
| Diagnostics bar | Shows the **Diagnostics** heading, the error and warning counts, and the declared, expected and relationship counts. It expands and collapses from the bar. |
| Editor position control | Three icon buttons in the graph toolbar: below, beside, and **Diagram only**. The active one is marked pressed. |
| Resize bar | Drag to resize, or use the arrow keys, Home and End. Double-click resets. |
| Dialog | Modal, with a title, a close button labelled with its name, and focus returned to the opener when it closes. |
| Focus | A visible outline on buttons, links, inputs, selects and summaries when focused with the keyboard. Do not remove it. |
| Empty state | Centred in its region, with a short title, one explanation and at most one primary action. Do not show resources as decoration. A still from the film may sit behind the words, and nothing else. |

## 7. Responsive layout

The breakpoints are in `src/styles/responsive.css`.

- **1240px wide or less:** the explorer and inspector narrow, and the search button drops its shortcut text.
- **900px wide or less:** the rail shows icons only, and the top bar shows icons only. The page scrolls, with the diagram, the editor and the details one below the other. The editor position control and the resize bar are hidden, and the editor is stacked below the diagram.
- **680px wide or less:** the rail narrows further, the explorer opens from a button in the top bar as a drawer, and the persistence status moves under the project name.
- Panels resize with the layout. Do not animate width, height, top, or left. Overlays may animate `transform` and `opacity` only.

## 8. Motion and accessibility

- Standard transitions run for 120 to 160 ms with the `--ease-out` curve. Only `transform` and `opacity` animate for panels and menus.
- Direct manipulation such as pan, zoom, drag and source navigation is immediate.
- No animated fake traffic. No edge runs as if traffic were moving along it, and no particles. Motion is used only to explain a change, as set out below.
- With `prefers-reduced-motion: reduce`, transitions are effectively removed, and so is all the motion below. Functionality must not depend on animation.
- With `prefers-contrast: more`, muted text and borders become stronger. With `prefers-reduced-transparency: reduce`, translucent surfaces are made opaque.
- Never use colour alone for category, provenance, selection or severity. Keep the text, the icons and the dashed or dotted borders.
- Graph information must also be reachable from the resource list and the inspector, with keyboard-focusable controls. Canvas-only hover information is not enough.

### Motion that explains

Each of these plays once, and never replays when the view changes. The motion for cards and links is limited to 40 new items at once. A larger change, such as an import, appears without motion.

| Place | What it shows | Why it helps |
| --- | --- | --- |
| Diagram cards | A new card rises into place once, one after another. | The eye finds what an edit added. |
| Diagram links | A new link draws itself once, with one light pulse along it. Links on the first diagram of a project appear whole. | Shows which connection is new. |
| Simulation Lab and comparisons | Added cards rise, and removed cards sink and fade once. | Shows what a scenario or a comparison changed. |
| Canvas | While the project has errors, the canvas turns to a red haze. The Diagnostics bar lists the errors. | The same fact as the words, shown as weather. |
| Reading YAML | A light line sweeps along the status panel while the YAML is read or the layout is worked out. | Shows that work is in progress. |
| Studio | Opening the Studio from the welcome page cross-fades from the welcome page. | Keeps the reader in place. |

The reading sweep is the one motion that repeats. It repeats only while its status is on screen, and under reduced motion it rests at a fixed point.

Parts of the app that stay still: the Monaco editor, the diagnostics list, the inspector and the resource list.

## 9. Welcome page

The page at `/welcome/` introduces k8scnvs to a new visitor. It has its own HTML file (`welcome/index.html`), its own styles (`src/welcome/welcome.css`) and no React. It shares the colour and type tokens with the app and is always dark, like its film. Its header and panels are glass, because they float over the picture.

- **One stage:** a single full-screen film sits behind the page, and scrolling moves through it. The shots are `journey`, which carries the whole story, then the chapters `simulate`, `learn`, `helm` and `cluster`, and `plate`, the empty plain behind the later sections.
- **Hours carry meaning:** a cool grey dawn before the file opens, amber as it opens, red at the broken link, clear after the fix, and morning light once the system works.
- **Scenes take turns in place.** Scrolling moves time, not the page. Each scene stays on the screen while its parts arrive, are read, and pass by the reader. Each part comes from its own side, set with `data-from` in the HTML: left, right, above, below, far, near, or `here` for what only fades in or is built in place. Screenshots of the app arrive as panels that join into one window. The code is in `src/welcome/flow.ts` and `src/welcome/poses.ts`.
- **Movement follows the hand.** Everything glides to where the reader is with a spring that never overshoots, and it can turn around at any moment. When the reader stops between two scenes, the page goes on to the next one. A scene that has been there for a moment stands ready, so the next movement leads on right away. Someone who scrolls steadily gets a longer stretch to read it. It never moves by itself while a finger or a mouse button holds it. The mist and the grain are the only things that keep moving. The pause button, labelled **Pause background motion**, stops them.
- **An ordinary page when there is no room.** When a scene does not fit on the screen, such as in a very low window or with very large text, the whole page scrolls like any other page in front of the dimmed film.
- **Large stills load at rest.** When the page rests on a moment, the still for that moment loads in the largest width that exists for it, now up to 2560 pixels wide, so the picture is sharp on a large screen. `src/welcome/stillWidths.ts` lists the widths.
- **Words are real text** in the HTML. They can be selected, searched and read without JavaScript. Links, the keyboard and a search in the page lead to a scene that has already arrived.
- **Claims must be true.** Every sentence matches something documented in the [user guide](USER_GUIDE.md). No invented numbers, customers or quotes.
- **Still pictures** replace the moving film for reduced motion, for data saving, without JavaScript, and when the film cannot load. The styles are in `src/welcome/still.css`. Each still on the page also has a WebP copy for browsers that cannot read AVIF, such as Safari before 16.4. Those browsers never play the film.
- **Phones and portrait windows** get their own tall version of the film and the stills, at 760 pixels wide or less, or when the window is taller than it is wide.
- **Contrast:** text on the page keeps at least 4.5:1 against the brightest frame it sits over.
- **How the pictures are made** is described in [scripts/media/welcome](../scripts/media/welcome/README.md).
