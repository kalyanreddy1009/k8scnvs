# k8scnvs design and UX

This document describes how k8scnvs is organised for the user and how its core data is modelled. The visual contract (colour, type, spacing, component patterns) lives in [Design system](DESIGN_SYSTEM.md); the runtime and security architecture lives in [Architecture](ARCHITECTURE.md). Diagrams are GitHub-rendered Mermaid and describe behaviour that exists in the code; the links name the files they depict.

## 1. Information architecture

```mermaid
mindmap
  root((k8scnvs))
    Top bar
      Manage saved projects
      Import YAML manifest
      Import folder
      Import ZIP
      Download YAML
      Export menu
      Theme switch
    Navigation rail
      Architecture Studio
      Learning Lab
      Simulation Lab
      Helm Explorer
      Cluster Explorer
      Planned and disabled
        Overview
        Saved Projects
        Settings
    Architecture Studio
      Project explorer
        Project files
        Resource search
      Graph canvas
        Seven views
      YAML source editor
        File tabs
      Inspector
        Overview
        Configuration
        Relationships
        YAML
        Explanation
      Diagnostics panel
    Learning Lab
      27 lessons
      Beginner
      Intermediate
      Advanced
    Simulation Lab
      Replica scaling
      Pod failure
      Scheduling
      Networking
      Storage
      Configuration errors
    Helm Explorer
      Helm charts
      Kustomize
      Render comparison
    Cluster Explorer
      Cluster connection
      Observed snapshot
      Desired and observed drift
      Telemetry panel
      AI assistant
```

The product rail has eight buttons. Five are live destinations (Architecture Studio, Learning Lab, Simulation Lab, Helm Explorer, Cluster Explorer). Overview, Saved Projects, and Settings are rendered disabled with the title "Not available in this build"; saved projects are instead reached through the top bar's "Manage saved projects" dialog. The seven graph views are Application architecture, Network flow, Workload hierarchy, Cluster infrastructure, Storage architecture, Security relationships, and Namespace view, all filtering the same graph. The Inspector only shows tabs that apply to the selected resource (Configuration, Relationships, and YAML are conditional).

Sources: [`src/components/NavigationRail.tsx`](../src/components/NavigationRail.tsx), [`src/components/TopBar.tsx`](../src/components/TopBar.tsx), [`src/components/ExportMenu.tsx`](../src/components/ExportMenu.tsx), [`src/components/ProjectExplorer.tsx`](../src/components/ProjectExplorer.tsx), [`src/components/graphViews.ts`](../src/components/graphViews.ts), [`src/components/Inspector.tsx`](../src/components/Inspector.tsx), [`src/components/SimulationLab.tsx`](../src/components/SimulationLab.tsx), [`src/components/HelmExplorer.tsx`](../src/components/HelmExplorer.tsx), [`src/components/ClusterExplorer.tsx`](../src/components/ClusterExplorer.tsx), [`src/learning/catalog.ts`](../src/learning/catalog.ts).

### Workbench layout

Architecture Studio follows the layout contract in [Design system section 2 and 7](DESIGN_SYSTEM.md): a collapsible explorer on the left, a centre column with the graph above the docked editor, an inspector that only occupies a column while a resource or relationship is selected, and collapsible diagnostics below. Below 680 px the explorer becomes a native modal dialog opened from the top bar. Above 200 resources in more than one namespace, the Studio opens on a project map with one slab per namespace.

## 2. Project lifecycle

```mermaid
stateDiagram-v2
  [*] --> Sample: app opens with sample storefront
  Sample --> Imported: import YAML, folder or ZIP
  Sample --> NoValidConfig: import with no valid documents
  Imported --> NoValidConfig: no valid documents
  Imported --> Edited: type in the editor
  Sample --> Edited: type in the editor
  Edited --> Validated: analysis succeeds
  Edited --> Invalid: analysis reports errors
  Invalid --> Edited: keep editing, last valid graph stays visible
  Validated --> Edited: more edits
  Validated --> Saved: autosave succeeds
  Validated --> NotSaved: Secret source blocked or storage error
  NotSaved --> Saved: opt in to Secret persistence or remove the Secret
  Saved --> Edited: more edits
  Validated --> Exported: export diagram, report or source
  Exported --> Edited: continue
  NoValidConfig --> Imported: import a valid file
```

A fresh workspace opens with a sample storefront project rather than an empty canvas, so "empty" in the lifecycle is the **Sample** state. Every import clears the previous analysis immediately; an import with no valid Kubernetes documents shows "No valid configuration yet". While the current YAML has errors, the store keeps the previous valid graph and shows "Showing last valid configuration". Persistence has its own status (`disabled`, `loading`, `saving`, `saved`, `not-saved`, `error`, `conflict`, `unavailable`); a file whose source may contain a Secret stays **Not saved** unless the user opts in, while other files still save. Exporting source or project JSON that contains Secrets asks for confirmation.

Sources: [`src/store/workspace.ts`](../src/store/workspace.ts), [`src/App.tsx`](../src/App.tsx), [`src/persistence/projectRepository.ts`](../src/persistence/projectRepository.ts), [`src/persistence/secrets.ts`](../src/persistence/secrets.ts), [`src/components/ExportMenu.tsx`](../src/components/ExportMenu.tsx).

## 3. Cluster connection states

```mermaid
stateDiagram-v2
  [*] --> CheckingHelper
  CheckingHelper --> HelperUnavailable: pairing or health fails
  CheckingHelper --> NoCredentials: helper ready
  HelperUnavailable --> CheckingHelper: retry
  NoCredentials --> ContextsLoaded: kubeconfig file or manual token accepted
  ContextsLoaded --> AwaitingExecConfirm: context needs GKE or EKS plugin
  AwaitingExecConfirm --> ContextsLoaded: cancel
  AwaitingExecConfirm --> SnapshotRead: confirm exact command and server
  ContextsLoaded --> SnapshotRead: read snapshot
  SnapshotRead --> Watching: start watch
  Watching --> Reconnecting: connection lost
  Reconnecting --> Watching: resume or relist
  Reconnecting --> WatchError: bounds exceeded or terminal error
  Watching --> SnapshotRead: stop watch
  WatchError --> SnapshotRead: stop watch
  SnapshotRead --> NoCredentials: disconnect
  ContextsLoaded --> NoCredentials: disconnect
```

The Cluster Explorer first checks that the cluster helper is reachable (`checking`, `ready`, `unavailable`). Credentials live only in component memory. Watch status in the UI is one of `starting`, `running`, `reconnecting`, `stopping`, `stopped`, or `error`; the diagram collapses `starting` and `stopping` into the transitions. Observed data older than 60 seconds is shown as `stale`, never as current.

Sources: [`src/components/ClusterExplorer.tsx`](../src/components/ClusterExplorer.tsx), [`src/cluster/watchState.ts`](../src/cluster/watchState.ts), [`src/observed/drift.ts`](../src/observed/drift.ts), [`src/cluster/client.ts`](../src/cluster/client.ts).

## 4. Core data model

```mermaid
classDiagram
  class StoredProject {
    string id
    string name
    int schemaVersion
    int revision
    bool secretPersistenceOptIn
    string activeVariantId
    string viewMode
  }
  class StoredVariant {
    string id
    string name
    string activeFileId
    int layoutRevision
  }
  class SourceDocument {
    string id
    string name
    string source
    int revision
    bool containsSecret
  }
  class Layout {
    string nodeId
    float x
    float y
  }
  class NormalizedResource {
    string id
    string apiVersion
    string kind
    string name
    string namespace
    string scope
    string provenance
  }
  class ResourceNode {
    string id
    string kind
    string category
    string provenance
    bool synthetic
    bool stale
  }
  class Relationship {
    string id
    string source
    string target
    string type
    string explanation
  }
  class Finding {
    string id
    string severity
    string message
    string file
    int line
    int column
  }
  StoredProject "1" *-- "1..*" StoredVariant
  StoredVariant "1" *-- "1..*" SourceDocument
  StoredVariant "1" *-- "0..*" Layout
  SourceDocument "1" --> "0..*" NormalizedResource : parsed into
  NormalizedResource "1" --> "1..*" ResourceNode : graph nodes
  ResourceNode "1" --> "0..*" Relationship : source or target
  SourceDocument "1" --> "0..*" Finding : located diagnostics
```

In code the types are `StoredProject`, `StoredVariant`, and `StoredFile` (persisted), `WorkspaceVariant` and `WorkspaceFile` (in memory), and `NormalizedResource`, `ResourceNode`, `ResourceRelationship`, and `Diagnostic` (analysis output); the diagram uses the document names from the product vocabulary. Resource identity is exactly API group + kind + namespace + name; API version and file path are source metadata, so the same identity may appear in different variants but a duplicate within one variant is an error naming both locations. Node provenance is `declared`, `expected`, `observed`, or `simulated`; relationship type is `explicit`, `selector`, `inferred`, `observed`, or `unresolved`. A layout is a map from node ID to position, stored per variant. The analysis graph itself (`ResourceGraph`) is recomputed from the sources and is not persisted.

Sources: [`src/core/model.ts`](../src/core/model.ts), [`src/store/workspace.ts`](../src/store/workspace.ts), [`src/persistence/projectRepository.ts`](../src/persistence/projectRepository.ts).

## 5. Design system summary

The full contract, including usage rules and every component pattern, is in [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md). Highlights:

| Area | Contract |
| --- | --- |
| Character | Local-first workbench, graph first, dense but not cramped. Atmosphere only behind the diagram, in empty and start panels, the About header and the welcome page. Glass only on floating surfaces. No animated fake traffic |
| Grid and radius | 4 px base grid (`--space-1` to `--space-6`); radius 6 px controls, 8 px nodes, 10 px panels, 4 px badges |
| Layout | 56 px top bar, about 232 px explorer, flexible centre, about 320 px inspector shown only on selection |
| Fonts | Geist Variable for UI and JetBrains Mono Variable for YAML and identifiers, bundled locally with system fallbacks |
| Motion | 120 to 160 ms ease-out for controls, `transform` and `opacity` only. Motion explains a change, plays once, and is off under reduced motion: cards rise, new links draw, the canvas turns red haze while there are errors, and the Studio cross-fades from the welcome page. On the welcome page, scrolling moves scenes in and out in place. No animated fake traffic |

Colour tokens, as specified in the design system:

| Token | Dark | Light |
| --- | --- | --- |
| `--canvas` | `#090c0e` | `#edf1f1` |
| `--surface` | `#10151a` | `#f6f9f9` |
| `--surface-raised` | `#192025` | `#ffffff` |
| `--text` | `#f3f1ec` | `#1f272b` |
| `--secondary` | `#a0a9ac` | `#525c62` |
| `--selection` | `#a9cbd8` | `#355f71` |
| `--action` | `#a9cbd8` | `#355f71` |
| `--error` | `#e78383` | `#b54343` |
| `--warning` | `#d7b85c` | `#866313` |
| `--info` | `#7fa8d8` | `#426d9e` |
| `--added` | `#5fb48d` | `#297451` |

Resource category colours (dark / light) keep a stable meaning and always travel with an icon, shape, and word:

| Category | Dark | Light |
| --- | --- | --- |
| Workload | `#8fb0dc` | `#2f619c` |
| Network | `#7fc0bf` | `#1f6f70` |
| Storage | `#d3a274` | `#9a4c1c` |
| Configuration | `#cfba7a` | `#755a0c` |
| RBAC and security | `#b3a1d6` | `#6d539c` |

Provenance is encoded by outline as well as text: declared resources are solid and labelled **Declared**, expected resources are dashed and labelled **Expected**, and simulated results are always labelled **Simulated**.

The colour values above are the ones in [`src/styles/tokens.css`](../src/styles/tokens.css) and [`src/components/resourceCategories.ts`](../src/components/resourceCategories.ts). The full token list, with the role of each token, is in [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) section 3.

## 6. Accessibility commitments

| Commitment | How it is met | Evidence |
| --- | --- | --- |
| Keyboard | Nodes and edges open with Enter or Space, Escape closes the inspector and restores focus, inspector and renderer tabs use roving tabindex with Arrow, Home and End, the mobile explorer is a native modal dialog with an Escape path | `e2e/workflows.spec.ts`, `src/components/Inspector.tabs.test.tsx`, `src/App.test.tsx` |
| Reduced motion | A `prefers-reduced-motion: reduce` rule shortens transitions and animations to 0.01 ms. Card arrivals, link draws, removed-card sinks and the Studio cross-fade are removed, and the reading sweep rests at a fixed point. Graph fitting is instant. The welcome page shows still pictures. Behaviour does not depend on animation | [`src/styles/preferences.css`](../src/styles/preferences.css), [`src/styles/graph.css`](../src/styles/graph.css), `e2e/reduced-motion.spec.ts` |
| Contrast | Meaningful small text is held to 4.5:1 in both themes; a `prefers-contrast: more` block raises muted, secondary, and border tokens | `src/styles/contrast.test.ts`, axe checks at 375, 768, and 1280 px in both themes |
| Themes | Dark and light, switched from the top bar, with matching Monaco themes | [`src/components/monacoThemes.ts`](../src/components/monacoThemes.ts), `e2e/responsive.spec.ts` |
| Not colour alone | Category, provenance, severity, and drift states always include an icon, outline style, or text | [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) sections 3 and 5 |
| Names and targets | Icon-only controls have accessible names; the design system sets 40 px hit areas for icon buttons and tabs | [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) section 6 |

Not covered: there is no dedicated `forced-colors` stylesheet. Accessibility testing is automated axe plus focused keyboard tests in Chromium only; it makes no claim of exhaustive or cross-browser coverage.
