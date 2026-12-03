MASTER PRODUCT BUILD PROMPT

Project: KubeCanvas

Interactive Kubernetes Architecture Visualizer and Learning Platform

⸻

1. ROLE AND RESPONSIBILITY

Act as a senior full-stack software architect, Kubernetes specialist, platform engineer, UI/UX designer, developer-tool product designer and technical educator.

Your responsibility is to design, architect, implement, test and deliver a production-quality web application called KubeCanvas.

Do not approach this as a simple CRUD application, YAML editor, diagram generator or Kubernetes dashboard.

Build a complete interactive platform that helps developers and learners understand Kubernetes by visualizing how their configurations translate into Kubernetes resources, how those resources relate to each other, and how the system behaves at runtime.

You must take ownership of the entire development lifecycle:

* Requirements analysis.
* Technical architecture.
* Technology selection.
* UI/UX design.
* Frontend development.
* Backend development.
* Kubernetes integration.
* Configuration parsing.
* Architecture graph generation.
* Simulation and learning functionality.
* Automated testing.
* Documentation.
* Performance optimization.
* Security.
* Deployment preparation.

Work incrementally. Establish a working foundation before implementing advanced functionality.

Do not generate the entire application in one uncontrolled code-generation pass.

⸻

2. PRODUCT VISION

KubeCanvas should provide a visual environment in which users can write, import, modify and explore Kubernetes configurations while seeing their architecture update in real time.

The platform should support three primary operating modes:

1. Design Mode: Visualize the architecture described by local Kubernetes manifests, Helm charts and Kustomize configurations.
2. Live Cluster Mode: Connect to an actual Kubernetes cluster and visualize its observed resources and state.
3. Learning and Simulation Mode: Explore Kubernetes concepts, experiment with configurations, simulate expected behaviour and understand the consequences of changes.

The application must distinguish between:

* Declared configuration.
* Rendered configuration.
* Validated configuration.
* Expected Kubernetes behaviour.
* Observed cluster state.
* Actual network and application telemetry.

Never present an expected state as an observed fact.

The product should be local-first. Users must be able to use the main visualization and learning functionality without connecting to a Kubernetes cluster.

Cluster connectivity must be optional.

⸻

3. PRODUCT OBJECTIVES

The application must accomplish the following:

1. Convert Kubernetes YAML into interactive architecture diagrams.
2. Automatically understand relationships between Kubernetes resources.
3. Visualize Pods, containers, Deployments, ReplicaSets, Services, Ingresses, Nodes, namespaces and storage.
4. Show how traffic is intended to flow through an application.
5. Visualize Helm charts after actual template rendering.
6. Support Kustomize bases and overlays.
7. Synchronize code edits with the architecture diagram in near real time.
8. Allow users to select visual resources and navigate to their corresponding YAML.
9. Explain Kubernetes concepts in context.
10. Provide guided learning exercises.
11. Simulate configuration changes and expected Kubernetes behaviour.
12. Connect optionally to actual Kubernetes clusters.
13. Compare desired configuration with observed cluster state.
14. Visualize actual traffic only when appropriate telemetry is available.
15. Provide useful validation, diagnostics and troubleshooting assistance.

⸻

4. TARGET USERS

Design the application for multiple levels of Kubernetes experience.

Beginners

Users learning:

* Containers.
* Pods.
* Deployments.
* ReplicaSets.
* Services.
* Ingress.
* ConfigMaps.
* Secrets.
* Persistent storage.
* Namespaces.

They should be able to understand Kubernetes without having to interpret large YAML files mentally.

Intermediate developers

Users working with:

* Multi-container Pods.
* Helm charts.
* Kustomize.
* RBAC.
* NetworkPolicies.
* Autoscaling.
* Scheduling.
* StatefulSets.
* DaemonSets.
* Jobs and CronJobs.

Platform engineers and DevOps engineers

Users working with:

* Large Kubernetes architectures.
* Production clusters.
* Multiple namespaces.
* Multiple Nodes.
* Service meshes.
* GitOps.
* Operators and CRDs.
* Infrastructure observability.
* Configuration troubleshooting.

The UI should adapt to the complexity of the architecture without overwhelming beginners.

⸻

5. PRODUCT DESIGN AND VISUAL EXPERIENCE

This is a critical requirement.

Build a premium developer-oriented interface.

The visual experience should feel like a combination of a modern IDE, cloud architecture designer and interactive technical learning environment.

Avoid generic admin dashboard templates.

5.1 Visual design direction

Use a modern, restrained developer-tool aesthetic.

Preferred characteristics:

* Dark theme as the primary default.
* Proper light theme.
* Neutral dark backgrounds.
* Subtle borders.
* Clear visual hierarchy.
* Refined typography.
* Consistent spacing.
* High-quality icons.
* Smooth transitions.
* Subtle depth and shadows.
* Carefully designed information density.
* Readable technical content.
* Responsive layouts.

Use a consistent design system.

Suggested visual references:

* VS Code.
* Linear.
* Vercel.
* Raycast.
* Figma.
* Modern cloud infrastructure consoles.

Do not copy these applications. Use their design quality as inspiration.

Avoid:

* Excessive gradients.
* Excessive glowing effects.
* Unnecessary glassmorphism.
* Oversized cards.
* Randomly colored nodes.
* Excessive rounded corners.
* Distracting animations.
* Generic AI-generated dashboard aesthetics.

The architecture diagram must remain the visual centre of the application.

5.2 Design system

Establish reusable design tokens for:

* Background colours.
* Surface colours.
* Borders.
* Typography.
* Spacing.
* Component dimensions.
* Border radii.
* Shadows.
* Resource categories.
* Status indicators.
* Animation timing.
* Interactive states.

Resource categories should have consistent visual semantics.

Example:

* Workloads: Blue.
* Networking: Cyan.
* Storage: Orange.
* Configuration: Amber.
* Security and RBAC: Purple.
* Cluster infrastructure: Slate.
* Healthy runtime status: Green.
* Warning: Yellow.
* Error: Red.

Use colours consistently. Never rely on colour alone to communicate status.

5.3 Navigation

Build a navigation structure with:

* Overview.
* Architecture Studio.
* Learning Lab.
* Simulation Lab.
* Helm Explorer.
* Cluster Explorer.
* Saved Projects.
* Settings.

Some sections can initially be implemented as progressive modules, but the architecture should support them.

⸻

6. MAIN APPLICATION WORKSPACE

Create an advanced three-panel architecture workspace.

The primary workspace should contain:

Left panel: Project and resource explorer

Display:

* Project files.
* Manifest files.
* Helm charts.
* Values files.
* Kustomize directories.
* Resource hierarchy.
* Namespaces.
* Resource types.
* Search.
* File navigation.

Allow users to collapse this panel.

Centre panel: Architecture visualization

This is the most important area.

Display:

* Kubernetes resources.
* Relationships.
* Traffic paths.
* Workload groupings.
* Namespaces.
* Nodes.
* Pods.
* Containers.
* Storage relationships.
* Configuration dependencies.

Support:

* Pan.
* Zoom.
* Drag.
* Multi-select.
* Auto-layout.
* Fit to screen.
* Minimap.
* Search and focus.
* Expand and collapse.
* Group and ungroup.
* Relationship highlighting.
* Graph filtering.
* Diagram export.

Right panel: Inspector

When a resource is selected, display:

* Resource name.
* Kind.
* Namespace.
* API version.
* Labels.
* Annotations.
* Specifications.
* Status, when available.
* Relationships.
* Dependencies.
* Container configuration.
* Resource limits.
* Ports.
* Volumes.
* Events, when connected to a cluster.
* Explanation of the resource.
* Corresponding source file.

Provide tabs such as:

1. Overview.
2. Configuration.
3. Relationships.
4. YAML.
5. Events.
6. Explanation.

Only show applicable tabs.

Bottom panel: Diagnostics and activity

Include:

* YAML validation errors.
* Warnings.
* Helm rendering logs.
* Resource counts.
* Configuration analysis.
* Cluster events.
* Simulation output.
* Background processing status.

Allow this panel to collapse.

⸻

7. LIVE YAML EDITOR

Implement a high-quality code editing experience using Monaco Editor or an equivalent established editor.

Requirements:

* YAML syntax highlighting.
* Kubernetes schema validation.
* Autocomplete where feasible.
* Error markers.
* Line numbers.
* Folding.
* Search and replace.
* Multiple open files.
* Tabs.
* Unsaved change indicators.
* Formatting.
* Keyboard shortcuts.
* YAML document separation.
* Context-aware resource assistance.

Real-time synchronization

The editor must synchronize with the architecture graph.

Example:

User changes:

replicas: 3

to:

replicas: 5

Expected behaviour:

1. Detect the change.
2. Debounce processing.
3. Parse the YAML.
4. Validate the relevant document.
5. Update the internal resource model.
6. Recalculate affected relationships.
7. Update the architecture graph.
8. Display the updated replica count.
9. Explain the configuration change where useful.

Do not rebuild the entire graph unnecessarily.

Implement incremental graph updates where practical.

Error handling

If the user is midway through writing invalid YAML:

* Preserve the last valid diagram.
* Show the current parsing error.
* Highlight the affected file and line.
* Indicate that the diagram represents the last valid configuration.
* Never silently replace a valid diagram with an empty graph.

Provide a clear distinction between current editor state and last successfully parsed state.

⸻

8. KUBERNETES RESOURCE INTELLIGENCE ENGINE

Build a dedicated resource interpretation layer.

Do not directly couple YAML parsing with frontend diagram components.

The architecture should follow:

YAML Input
→ Parser
→ Normalized Resource Model
→ Relationship Engine
→ Resource Graph
→ Visualization Renderer

8.1 Initial resource support

Support at minimum:

Workloads

* Pod.
* Deployment.
* ReplicaSet.
* StatefulSet.
* DaemonSet.
* Job.
* CronJob.

Networking

* Service.
* Ingress.
* Gateway API resources.
* NetworkPolicy.
* EndpointSlice.

Configuration

* ConfigMap.
* Secret.
* ResourceQuota.
* LimitRange.

Storage

* PersistentVolume.
* PersistentVolumeClaim.
* StorageClass.
* Volume attachments and supported volume references.

Security and identity

* ServiceAccount.
* Role.
* RoleBinding.
* ClusterRole.
* ClusterRoleBinding.
* Pod security context.
* Container security context.

Scaling and scheduling

* HorizontalPodAutoscaler.
* PodDisruptionBudget.
* PriorityClass.
* Node.
* Resource requests and limits.
* Affinity and anti-affinity.
* Node selectors.
* Taints and tolerations.

Cluster infrastructure

* Namespace.
* CustomResourceDefinition.
* Custom resources.
* RuntimeClass.

Implement resource support progressively.

Unknown resource kinds must not crash the application.

Represent unknown resources using a generic resource component with their metadata and raw configuration.

8.2 Normalized resource model

Create a stable internal data model.

Every parsed resource should preserve:

* API version.
* Kind.
* Name.
* Namespace.
* Labels.
* Annotations.
* Source file.
* Source line information where available.
* Parsed specification.
* Validation state.
* Origin type.
* Relationships.
* Observed status, if available.

Preserve original YAML separately from normalized data.

Do not discard information that may be needed by future resource-specific visualizations.

8.3 Relationship engine

Implement explicit relationship rules.

Examples:

Deployment → ReplicaSet → Pod.

Service → matching Pods through label selectors.

Ingress → Service.

Gateway API routes → Gateway and backend Services.

Pod → ConfigMap.

Pod → Secret.

Pod → PersistentVolumeClaim.

PersistentVolumeClaim → PersistentVolume.

Pod → ServiceAccount.

RoleBinding → Role and subjects.

HPA → scale target.

NetworkPolicy → selected Pods and policy rules.

Relationships must be derived from actual resource fields.

Never draw a relationship merely because two resources have similar names.

Relationship confidence

Support relationship categories:

* Explicit reference.
* Selector-based relationship.
* Inferred relationship.
* Observed runtime relationship.
* Unresolved reference.

Display the relationship type when the user selects an edge.

For selector-based relationships, show which labels matched.

For unresolved relationships, display the missing resource or mismatched selector.

⸻

9. ARCHITECTURE GRAPH ENGINE

Build an extensible graph engine.

Use React Flow or a similarly capable graph library.

Use ELK.js or another appropriate graph layout engine.

The graph engine must be independent of Kubernetes parsing.

Required capabilities

* Directed edges.
* Multiple node types.
* Custom node components.
* Custom edge components.
* Grouped resources.
* Nested containers.
* Namespace boundaries.
* Node boundaries.
* Expandable resource groups.
* Multiple layouts.
* Automatic layout.
* Manual positioning.
* Persistent layout preferences.
* Edge labels.
* Relationship tooltips.
* Graph filtering.
* Graph search.
* Large graph optimization.

Layout modes

Implement:

1. Application architecture.
2. Network flow.
3. Workload hierarchy.
4. Cluster infrastructure.
5. Storage architecture.
6. Security relationships.
7. Namespace view.

The same resource graph should support multiple visual perspectives.

Do not create separate disconnected data models for each view.

Graph performance

Optimize for:

* Hundreds of resources.
* Large multi-namespace configurations.
* Incremental updates.
* Efficient relationship recalculation.
* Smooth zoom and pan.
* Lazy rendering of complex resource details.

Provide graph simplification and grouping options for large architectures.

⸻

10. HELM CHART INTEGRATION

Helm support is a core requirement.

Use the official Helm tooling or Helm SDK where appropriate.

Do not attempt to implement the Helm Go template language independently.

Support:

* Local chart import.
* Chart.yaml.
* Chart dependencies.
* templates/.
* values.yaml.
* Custom values files.
* Multiple values overrides.
* Release names.
* Namespace selection.
* Kubernetes version options.
* API capability inputs where supported.
* Rendered manifests.
* Render errors.
* Template diagnostics.

Use actual chart rendering.

Provide an experience similar to:

1. Import Helm chart.
2. Inspect chart structure.
3. Select values files.
4. Override values.
5. Render chart.
6. Parse generated Kubernetes resources.
7. Generate architecture graph.
8. Inspect relationships.
9. Identify unresolved references.
10. Explain the resulting architecture.

Allow users to modify a values file and immediately visualize the resulting architecture after rerendering.

Helm comparison

Support comparing two rendered configurations.

For example:

production-values.yaml vs staging-values.yaml.

Display:

* Added resources.
* Removed resources.
* Modified resources.
* Changed replica counts.
* Changed images.
* Changed ports.
* Changed resource requests and limits.
* Changed configuration references.

Provide a visual architecture diff.

⸻

11. KUSTOMIZE INTEGRATION

Support:

* Base configurations.
* Overlays.
* Patches.
* ConfigMap generators.
* Secret generators.
* Namespace transformations.
* Common labels.
* Image transformations.

Use actual Kustomize rendering.

Visualize the final rendered resources rather than merely displaying the original file structure.

Allow users to switch between overlays and compare their resulting architectures.

⸻

12. SIMULATION ENGINE

Create a simulation system that explains the consequences of configuration changes.

Initially, simulation should be analytical and educational.

Do not pretend to run a real Kubernetes scheduler or control plane unless an actual cluster or compatible simulation environment is used.

Simulation scenarios

Replica scaling

Change replicas from 2 to 5.

Visualize:

* Existing Pods.
* Expected additional Pods.
* Expected container instances.
* ReplicaSet desired count.
* Service selector relationships.

Pod failure

Simulate a Pod becoming unavailable.

Explain:

* Readiness impact.
* Service endpoint changes.
* ReplicaSet reconciliation.
* Expected replacement behaviour.

Clearly distinguish simulated outcomes from actual events.

Scheduling

Evaluate available information about:

* Node selectors.
* Node affinity.
* Pod affinity.
* Taints.
* Tolerations.
* CPU requests.
* Memory requests.
* Resource availability.

Show candidate Nodes and explain eligibility or blocking conditions.

Do not claim exact scheduler outcomes unless the actual scheduling logic and relevant cluster state are available.

Networking

Simulate expected request paths:

External Client → Ingress/Gateway → Service → EndpointSlice → Pod.

Explain:

* Port.
* Target port.
* Protocol.
* Selector.
* Backend.
* Potential connectivity problems.

Storage

Explain:

* PVC binding.
* StorageClass references.
* Access modes.
* Volume mounting.
* Potential binding and topology constraints.

Configuration errors

Create educational scenarios involving:

* Incorrect selectors.
* Missing ConfigMaps.
* Missing Secrets.
* Invalid container ports.
* Image pull failures.
* Insufficient resource requests.
* Missing volume references.
* Incorrect Service targets.

The engine should explain the likely consequences rather than merely displaying a red error icon.

⸻

13. LEARNING LAB

The learning environment must be a first-class feature.

Create a structured Kubernetes curriculum.

Beginner modules

* What is a container?
* What is a Pod?
* Why do Deployments exist?
* How Services work.
* How Ingress works.
* ConfigMaps and Secrets.
* Persistent storage.
* Namespaces.

Intermediate modules

* StatefulSets.
* DaemonSets.
* Jobs and CronJobs.
* Probes.
* Resource requests and limits.
* Autoscaling.
* Affinity and anti-affinity.
* Taints and tolerations.
* RBAC.
* NetworkPolicies.

Advanced modules

* Gateway API.
* Operators and CRDs.
* Service meshes.
* Scheduling internals.
* Controller reconciliation.
* Cluster networking.
* Storage architecture.
* GitOps.
* Multi-cluster concepts.

Interactive lessons

Every lesson should have:

1. Concept explanation.
2. Example YAML.
3. Live architecture diagram.
4. Explanation of each resource.
5. Step-by-step execution flow.
6. Interactive experiment.
7. Knowledge check.
8. Practical challenge.

Users should be able to change the example configuration and see the architecture update.

Include a progress tracker.

Avoid turning the learning experience into a generic text-based course.

The diagram must be an integral part of each lesson.

⸻

14. LIVE CLUSTER INTEGRATION

Cluster connectivity must be optional.

Support an extensible Kubernetes connection layer.

Potential connection methods:

* Local kubeconfig.
* Explicitly configured remote cluster.
* Secure in-cluster deployment.

Start with local kubeconfig support.

Use Kubernetes client-go or another official Kubernetes client library.

Cluster features

* Connect to cluster.
* Select context.
* Select namespace.
* Inspect cluster Nodes.
* Inspect Pods.
* Inspect Deployments.
* Inspect Services.
* Inspect Ingresses.
* Inspect storage.
* Inspect events.
* Watch resource changes.
* Refresh resource state.

Read-only security model

Initial cluster integration must be read-only.

Do not automatically apply manifests or modify cluster resources.

Do not automatically switch Kubernetes contexts or run destructive commands.

Require explicit user confirmation for any future operation that modifies a cluster.

Implement least-privilege RBAC.

Never request cluster-admin privileges as a default requirement.

Live state

Display:

* Ready and unavailable Pods.
* Desired and available replicas.
* Container restart counts.
* Pod phases.
* Node health.
* Resource usage when metrics are available.
* Events.
* Observed resource relationships.

Use Kubernetes API watches for incremental updates where appropriate.

Handle:

* Reconnection.
* Expired resource versions.
* API errors.
* Watch interruptions.
* Permission failures.
* Cluster disconnections.

Do not assume that every cluster has Metrics Server installed.

Show unavailable metrics as unavailable, not as zero.

⸻

15. DESIRED VS ACTUAL STATE

Implement a comparison engine.

Compare:

Local or rendered desired configuration
against
Observed Kubernetes cluster state.

Show:

* Matching resources.
* Missing resources.
* Unexpected resources.
* Replica mismatches.
* Configuration differences.
* Image differences.
* Label differences.
* Port differences.
* Missing references.
* Health discrepancies.

Provide visual indicators and detailed explanations.

Distinguish differences that are expected due to Kubernetes defaults or admission mutation from genuine configuration drift.

Do not report every API-server default as a drift error.

⸻

16. ACTUAL TRAFFIC AND OBSERVABILITY

Architecture topology and actual traffic topology must be separate concepts.

Implement a telemetry integration layer.

Potential integrations:

* Prometheus.
* OpenTelemetry.
* Kiali.
* Istio.
* Supported CNI observability platforms.

Support visualization of actual metrics where available:

* Request volume.
* Request latency.
* Error rates.
* Service-to-service traffic.
* Traffic direction.
* Endpoint health.

Do not fabricate traffic.

Do not animate a request path and present it as real traffic unless it is backed by actual telemetry.

Use visual legends to differentiate:

* Intended connection.
* Discovered runtime relationship.
* Observed traffic.

This distinction is mandatory.

⸻

17. AI-POWERED KUBERNETES ASSISTANT

Build an optional AI assistance layer.

The AI must be context-aware.

It should receive relevant structured resource information and source configuration rather than relying solely on generic Kubernetes knowledge.

Assistant capabilities

* Explain selected resources.
* Explain relationships.
* Explain the architecture.
* Explain traffic paths.
* Explain manifest fields.
* Identify likely configuration issues.
* Suggest improvements.
* Compare architectures.
* Explain Kubernetes errors.
* Generate learning exercises.
* Answer questions about the currently loaded chart.

Example questions:

* Why is this Service not connected to any Pods?
* What happens if I increase replicas to five?
* Why is this Pod not eligible for this Node?
* How does this Ingress reach my Deployment?
* What is the difference between a Deployment and a StatefulSet?
* Which resources depend on this ConfigMap?

AI grounding requirements

The AI must:

1. Identify the resources relevant to the question.
2. Use actual configuration data.
3. Reference source files and resource names.
4. Distinguish verified facts from assumptions.
5. State when information is unavailable.
6. Never invent runtime state.
7. Never invent relationships.
8. Avoid exposing Secret values.

AI must be optional.

The core platform must work without an AI provider or API key.

Support a provider abstraction so different AI models can be integrated later.

⸻

18. IMPORT AND EXPORT

Support importing:

* YAML files.
* Multi-document YAML.
* ZIP archives.
* Helm charts.
* Kustomize directories.
* Existing Kubernetes project folders.

Support exporting:

* Architecture diagrams as SVG.
* Architecture diagrams as PNG.
* Architecture diagrams as PDF.
* Resource inventory.
* Rendered YAML.
* Relationship data.
* Project configuration.

Preserve the original manifest files.

Exported diagrams should include a title, legend and resource labels.

⸻

19. PROJECT MANAGEMENT

Allow users to:

* Create projects.
* Import projects.
* Save projects.
* Reopen projects.
* Rename projects.
* Organize files.
* Save diagram layouts.
* Save selected visualization mode.
* Maintain multiple configuration variants.

Use a suitable local persistence strategy initially.

Do not introduce a complex user-account system unless required.

Keep the architecture ready for optional authentication and cloud synchronization in the future.

⸻

20. TECHNICAL ARCHITECTURE

Use a modular architecture.

Recommended initial technology choices:

Frontend

* React.
* TypeScript.
* Vite or an equivalent modern build system.
* Tailwind CSS.
* shadcn/ui or an equivalent accessible component system.
* Monaco Editor.
* React Flow.
* ELK.js.
* Zustand or another appropriate state-management library.
* TanStack Query where server-state management is needed.

Backend

* Go.
* Kubernetes client-go.
* Helm SDK or official Helm CLI.
* Kustomize CLI or supported library integration.
* REST API or another well-defined interface.
* WebSocket or Server-Sent Events for real-time application updates where appropriate.

Processing

Create separate modules for:

* File ingestion.
* YAML parsing.
* Kubernetes schema validation.
* Helm rendering.
* Kustomize rendering.
* Resource normalization.
* Relationship detection.
* Graph construction.
* Graph layout.
* Simulation.
* Cluster access.
* Telemetry.
* AI integration.

Persistence

Start with local project storage.

Choose a lightweight persistence mechanism based on actual requirements.

Avoid adding PostgreSQL, Redis or other infrastructure without a demonstrated need.

Deployment

Support:

* Local development.
* Docker-based execution.
* Production web deployment.
* Optional local backend execution for kubeconfig access.

Important: A browser-only frontend cannot safely access arbitrary local files, execute Helm binaries or securely use local kubeconfig credentials without an appropriate local backend or desktop bridge.

Design the application with this limitation in mind.

⸻

21. SECURITY REQUIREMENTS

Security is mandatory.

Implement:

* Secure file processing.
* Input validation.
* Safe archive extraction.
* YAML resource limits.
* Helm chart execution isolation.
* Command argument validation.
* No shell interpolation of untrusted input.
* Secret redaction.
* Secure kubeconfig handling.
* Least-privilege cluster access.
* No unnecessary credential persistence.
* Secure API communication.
* Dependency vulnerability checks.

Never expose Secret data in:

* Logs.
* Architecture diagrams.
* AI context.
* Error messages.
* Exported reports.

Display Secret resource names and metadata where appropriate, but not secret values by default.

Treat uploaded Helm charts and project files as untrusted input.

⸻

22. PERFORMANCE AND RELIABILITY

The application must remain responsive while users edit large configurations.

Requirements:

* Debounced processing.
* Incremental parsing where practical.
* Background processing for expensive rendering.
* Efficient graph updates.
* Virtualized lists when necessary.
* Lazy loading of complex resource details.
* Graceful handling of malformed YAML.
* Proper error boundaries.
* Cancellation of outdated rendering jobs.
* Resource cleanup.
* Watch reconnection handling.

Establish measurable performance targets after profiling representative configurations.

Do not sacrifice correctness for superficial responsiveness.

⸻

23. TESTING STRATEGY

Implement tests at every architectural layer.

Unit tests

Test:

* YAML parsing.
* Resource normalization.
* Label selectors.
* Relationship detection.
* Graph generation.
* Helm rendering integration.
* Configuration comparison.
* Simulation rules.

Integration tests

Test:

* YAML editor to graph synchronization.
* Helm import and rendering.
* Kustomize rendering.
* Resource inspection.
* Cluster connection.
* Watch updates.
* Desired versus actual state comparison.

End-to-end tests

Test important user workflows:

1. Create a project.
2. Write a Deployment.
3. Add a Service.
4. See the relationship appear.
5. Change replicas.
6. Observe the diagram update.
7. Import a Helm chart.
8. Change values.
9. Compare rendered configurations.
10. Connect to a test cluster.
11. Inspect observed resources.
12. Disconnect safely.

Use a local test cluster such as kind or k3d where practical.

Use realistic sample projects rather than relying only on trivial test fixtures.

⸻

24. IMPLEMENTATION ROADMAP

Build incrementally in the following phases.

Phase 0: Discovery and architecture

Before coding:

* Inspect the available development environment.
* Inspect existing repository files.
* Identify existing conventions.
* Establish technical architecture.
* Identify dependencies.
* Create the project roadmap.
* Define interfaces between modules.
* Document assumptions and unresolved decisions.

Do not overwrite existing work without understanding it.

Deliver:

* Architecture document.
* Technology decisions.
* Repository structure.
* Implementation plan.
* Initial acceptance criteria.

Phase 1: Application foundation

Implement:

* Frontend project.
* Backend foundation.
* Design system.
* Navigation.
* Main workspace.
* Theme support.
* Project creation and loading.
* Basic file handling.

Deliver a functioning application shell.

Phase 2: YAML and graph foundation

Implement:

* YAML editor.
* YAML parsing.
* Resource normalization.
* Initial resource types.
* Relationship engine.
* Graph renderer.
* Resource inspector.
* Live editor synchronization.

Acceptance criterion:

A user can write a Deployment and Service and immediately see the corresponding resource relationships.

Phase 3: Kubernetes resource coverage

Implement progressively:

* Workloads.
* Networking.
* Storage.
* Configuration.
* RBAC.
* Scheduling.
* Gateway API.
* Custom resource handling.

Add test fixtures for every supported resource type.

Phase 4: Helm and Kustomize

Implement:

* Chart import.
* Rendering.
* Values overrides.
* Dependency handling.
* Overlay rendering.
* Architecture generation.
* Visual configuration diff.

Acceptance criterion:

A complete Helm chart can be imported, rendered and represented as an interactive architecture.

Phase 5: Learning and simulation

Implement:

* Learning modules.
* Contextual explanations.
* Guided tutorials.
* Replica simulation.
* Failure scenarios.
* Scheduling analysis.
* Networking explanations.

Phase 6: Live cluster integration

Implement:

* Kubeconfig support.
* Cluster selection.
* Read-only API access.
* Resource discovery.
* Kubernetes watches.
* Runtime status.
* Desired versus actual comparison.

Phase 7: Observability and AI

Implement:

* Telemetry provider abstraction.
* Prometheus integration.
* OpenTelemetry integration.
* Optional Kiali integration.
* Context-aware AI assistant.

Phase 8: Production readiness

Complete:

* Security review.
* Performance testing.
* Error handling.
* Accessibility.
* Responsive design.
* Documentation.
* Docker support.
* Deployment documentation.
* Final acceptance testing.

⸻

25. DEVELOPMENT RULES FOR THE AI CODING AGENT

These instructions must be followed throughout development.

Rule 1: Build real functionality

Do not create a frontend filled with hardcoded Kubernetes diagrams.

Every generated resource must originate from parsed configuration or observed cluster data.

Rule 2: Maintain architectural separation

Do not place Kubernetes parsing logic inside React components.

Keep parsing, graph construction, simulation and rendering independent.

Rule 3: Work incrementally

Implement one phase at a time.

Run tests before moving to the next major phase.

Rule 4: Preserve working functionality

Do not unnecessarily rewrite completed modules.

Prefer small, reviewable changes.

Rule 5: Document decisions

Maintain:

* README.
* Architecture documentation.
* Development instructions.
* API documentation.
* Supported resource matrix.
* Known limitations.
* Implementation progress.

Rule 6: Avoid unnecessary dependencies

Prefer established, maintained libraries.

Evaluate dependencies before introducing them.

Rule 7: Do not fake advanced capabilities

If a capability requires a cluster, telemetry source, external service or unsupported CRD, explicitly identify that dependency.

Rule 8: Maintain visual quality

Do not compromise the design during implementation.

All new components must follow the established design system.

Rule 9: Validate continuously

Run type checks, linting, unit tests and integration tests regularly.

Rule 10: Report progress honestly

At the end of each implementation phase, report:

* What was implemented.
* What works.
* What was tested.
* What remains incomplete.
* Known limitations.
* Next implementation step.

Do not claim a feature is complete merely because its UI exists.

⸻

26. DEFINITION OF A SUCCESSFUL PRODUCT

The product should eventually satisfy these scenarios.

Scenario A: Basic Kubernetes learning

A beginner opens the application, writes a Deployment and sees the expected ReplicaSet and Pods represented visually.

They can click each resource and understand its purpose.

Scenario B: Multi-container application

A user defines three replicas with two containers per Pod.

The diagram shows three Pods, each containing two containers.

The resource inspector explains the difference between Pods, containers and replicas.

Scenario C: Service networking

A user creates a Service selecting the Deployment’s Pods.

The application identifies matching labels and draws the appropriate relationship.

If the selector is incorrect, the platform explains why no Pods match.

Scenario D: Helm architecture

A platform engineer imports a complete Helm chart and its values.

The platform renders the actual Kubernetes resources and produces a navigable architecture.

Scenario E: Configuration modification

A user changes a values file or manifest.

The application updates the resulting architecture and shows what changed.

Scenario F: Live cluster inspection

An engineer connects to a Kubernetes cluster using read-only credentials.

The application shows observed resource state and distinguishes it from the intended configuration.

Scenario G: Learning through experimentation

A learner deliberately breaks a Service selector.

The platform explains the consequence, highlights the disconnected relationship and teaches how to fix it.

⸻

27. FINAL PRODUCT STANDARD

The final product must be:

* Technically correct.
* Architecturally modular.
* Visually polished.
* Easy to learn.
* Useful to experienced engineers.
* Extensible.
* Secure.
* Testable.
* Maintainable.
* Suitable for future production deployment.

The core experience must remain useful without a Kubernetes cluster.

Do not prioritize the number of features over the correctness of the underlying resource interpretation.

The quality of the resource graph, relationship engine and educational explanations is more important than the number of UI screens.

⸻

28. YOUR FIRST TASK

Do not immediately start generating the entire application.

First:

1. Inspect the current working directory and development environment.
2. Identify whether a repository already exists.
3. Review available runtimes and dependencies.
4. Evaluate the recommended technology stack against the environment.
5. Produce a proposed system architecture.
6. Produce a proposed repository structure.
7. Identify technical risks and architectural decisions.
8. Establish an incremental implementation plan.
9. Identify the first functional milestone.
10. Present your findings and proposed implementation approach.

Once the architecture is established, begin Phase 1 and continue through subsequent phases.

Do not stop after creating a project plan. The objective is to build the working product.

If you encounter ambiguity, make a technically sound, reversible decision, document it and proceed. Ask for user input only when a decision materially affects the product architecture, security or user experience.

Final guiding principle:

KubeCanvas should make Kubernetes visible, understandable and explorable. A user should be able to move from writing a manifest to understanding the resulting architecture without needing to mentally reconstruct the entire Kubernetes system.