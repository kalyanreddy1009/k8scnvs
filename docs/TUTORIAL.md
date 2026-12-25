# k8scnvs tutorial

This tutorial takes you from zero to a working k8scnvs in a few minutes, then walks through every major feature. Each lesson has a goal, steps, what you should see, and a "Try this" challenge.

k8scnvs is a local-first Kubernetes architecture visualizer. Your YAML stays in your browser. Nothing leaves your machine unless you turn on an optional helper and say yes to a prompt.

Lessons 1 to 9 need only a browser. Lessons 10 and 11 need the optional cluster helper. For full detail on any area, see the [user guide](USER_GUIDE.md). If something goes wrong, see [troubleshooting](TROUBLESHOOTING.md).

![A tour of k8scnvs importing manifests](media/demo-import.png)

Sample files used below live in the repository's `testdata/` folder. Clone the repository to get them.

## Lesson 1: Run it

**Goal:** open k8scnvs in your browser.

**Option A: Docker.** The image is published from v1.0.0 on. Once a release exists, run:

```sh
docker run --rm -p 127.0.0.1:8080:8080 docker.io/kalyanreddy1009/k8scnvs:latest
```

Open <http://127.0.0.1:8080>. Always publish on `127.0.0.1` as shown. Do not publish on `0.0.0.0`.

**Option B: from source.** You need Node.js 26 and npm 11.

```sh
npm ci
npm run dev
```

Open the local URL that Vite prints.

The first time, a welcome page opens. Click **Open Studio**.

**What you should see:** the app opens with a sample project called "Boutique storefront". The canvas shows six resources: the two you declared, a Deployment and a Service, and four expected resources, a ReplicaSet and three Pods. The YAML editor sits below the diagram.

![The k8scnvs overview](media/app-overview.png)

**Try this:** click the sun or moon button at the top right. The theme switches. Until you pick a theme, the app follows your system setting. After you pick one, the app remembers your choice.

![Switching between dark and light themes](media/demo-theme.png)

## Lesson 2: Import your first manifests

**Goal:** load your own YAML.

Open the **Import** menu in the top bar. It offers three ways to load files:

1. **Folder.** Choose `testdata/folder`. It holds a Deployment and a Service.
2. **YAML file.** Choose a single `.yaml` or `.yml` file, for example `testdata/recovered-4.yaml`.
3. **ZIP archive.** Choose a `.zip` archive of YAML files.

**What you should see:** after a folder import, a notice says "Imported N YAML files from the folder." The explorer on the left lists each file, and the graph rebuilds. If you had unsaved changes, k8scnvs asks before replacing them.

![Importing a folder](media/demo-import.png)

If an import fails, for example because a file is too large, your current graph stays as it was.

**Try this:** import `testdata/import-invalid.yaml`. You should see the banner "No valid configuration yet" instead of the old graph.

## Lesson 3: Read the canvas

**Goal:** understand what the boxes and lines mean.

Re-import `testdata/recovered-4.yaml` (or reload the sample). Look at the canvas:

- **Resource cards** show the kind and name of each Kubernetes resource, with a tile in the colour of its category: workload (blue), network (cyan), storage (orange), configuration (amber), RBAC (purple). Unknown kinds are neutral silver.
- **Declared** resources come from your YAML and have no badge. **Expected** resources carry an **expected** badge and a dashed border. They are derived: a Deployment with `replicas: 4` expects one ReplicaSet and four Pods. Expected is never shown as observed.
- **Edges** are relationships. The legend on the diagram lists the types present: `explicit` (declared in a field, such as a volume pointing to a ConfigMap), `selector` (a label selector matched a target), `inferred` (derived, such as Deployment to ReplicaSet), `unresolved` (the target is not in this project), and `observed` (cluster only).
- A missing target has a red dashed border.
- The **minimap** shows the whole graph. Use **Fit view** to centre everything and **Auto layout** to re-run the layout.

Click an edge to read why it exists.

![The inspector explaining a relationship](media/inspector.png)

**Try this:** use the **Highlight relationship type** dropdown and pick `selector`. Only selector edges stand out.

## Lesson 4: Break and repair a Service selector

**Goal:** see a real diagnostic and fix it.

1. Import `testdata/selector-mismatch.yaml`. Its Service selects `app: missing`, but the Deployment's Pods are labelled `app: storefront`.
2. Click **Diagnostics** at the bottom to expand it. You should see `1 warning`: the Service selector matched no declared or expected Pods. The graph has no `selector` edge.
3. In the YAML editor, press Ctrl+H (Cmd+Option+F on macOS), find `app: missing`, replace it with `app: storefront`, and replace all.
4. Within a moment the diagnostics read `0 warnings` and three selector edges appear, one for each expected Pod.

![Editing YAML and watching the graph validate](media/demo-edit-validate.png)

After the edit, the status bar at the bottom shows **What changed**. You can click **Dismiss what changed** to hide it.

The editor also validates against bundled Kubernetes v1.34.12 schemas, offers completion, and can format YAML. Click a diagnostic's `file:line` button to jump to the source.

![Validation markers in the editor](media/editor-validation.png)

**Try this:** type `replicas: [` in a Deployment. The banner "Showing last valid configuration" appears and the graph is kept while you fix the syntax.

## Lesson 5: Switch views and inspect a resource

**Goal:** look at the same graph from seven angles.

Use the **Graph view** dropdown: Application architecture, Network flow, Workload hierarchy, Cluster infrastructure, Storage architecture, Security relationships, and Namespace view. Positions stay stable between views.

![Switching views](media/demo-views.png)

To inspect a resource, click a node. The inspector opens beside the graph with tabs: **Overview**, **Configuration** (secret values redacted), **Relationships**, **YAML**, and **Explanation**.

Keyboard path:

1. Tab to a node and press Enter or Space to select it.
2. Move focus to the tab list and use the Left and Right arrow keys, plus Home and End, to switch tabs.
3. Press Escape to close the inspector. Focus returns to where you were.

**Try this:** switch to **Network flow**, select the Service, and open the **Relationships** tab.

## Lesson 6: Helm and Kustomize rendering

**Goal:** render a chart and an overlay into a graph.

Rendering uses the official Helm and Kustomize SDKs through a small optional helper. **The helper is off by default.** Without it, the Helm Explorer page shows "Helper not running" in its header and a setup panel called "Turn on the render helper".

Enable it:

- From source (needs the Go toolchain listed in [DEPENDENCIES.md](DEPENDENCIES.md)): `npm run helper:dev -- --host 127.0.0.1 --port 5173` instead of `npm run dev`.
- With Docker: add `-e K8SCNVS_ENABLE_RENDER_HELPER=1` to the run command. The value must be exactly `1`.

The setup panel has copyable versions of these commands. After you start the helper, click **Check again**.

Then:

1. Click **Helm Explorer** in the left rail. The header should read "Helper connected".
2. On the **Helm charts** tab, click **Import folder** and choose `testdata/render/helm/storefront`.
3. Set Release name, Namespace, Kubernetes version, and API versions if you like. Tick `values-production.yaml` under **Values overrides**, set the Configuration name to `production`, and click **Render chart**.
4. You should see "Rendered 4 resources" and "Official helm SDK".
5. Untick that file, tick `values-staging.yaml`, name it `staging`, and render again.
6. Choose **Compare from** and **Compare to**, then click **Compare renders**, to see added, removed, and modified resources.
7. Click **Open rendered architecture** to send the result to Architecture Studio as a new variant.

For Kustomize, open the **Kustomize** tab, import `testdata/render/kustomize`, pick an **Overlay** such as `kustomize/overlays/production`, and click **Render overlay**.

![Helm Explorer](media/helm-explorer.png)
![Rendering and comparing Helm values](media/demo-helm.png)

Remote chart dependencies and remote Kustomize bases are never downloaded. Only local and vendored content renders.

**Try this:** change `replicaCount` in the staging values file using the built-in editor, render, and compare to production.

## Lesson 7: Projects

**Goal:** save, reopen, and understand what is never stored.

Your work autosaves in this browser. The top bar shows **Saved locally**, **Saving…**, or **Not saved**.

1. Click the project name in the top bar. The **Saved projects** dialog opens.
2. Choose **Rename current project** or **Create new project**. Create a variant to try an alternative without touching the original.
3. Close the tab, reopen the app, and open the project from the same dialog.

![Saved projects](media/projects.png)

**Secrets are not saved by default.** Import `testdata/secret.yaml`. The file shows a **Not saved** label while other files keep saving. You can opt in with "Persist raw Secret source in this browser". That is not encryption. Turning it off deletes the stored Secret source.

**Try this:** import `testdata/secret.yaml`, open the **Configuration** tab for the Secret, and confirm the values are redacted.

## Lesson 8: Export

**Goal:** get your work out.

Open the **Export** menu in the top bar. Its first item is **Download YAML (current manifest)**, which downloads the current file. The rest of the menu offers SVG diagram, PNG diagram, PDF diagram, Resource inventory (JSON), Relationship data (JSON), Project configuration (JSON), and Learning progress (JSON). Diagrams use the current view.

![The export menu](media/export-menu.png)

Reports leave Secret values out. The original YAML and project exports ask for confirmation first if any source may contain Secrets.

**Try this:** switch to **Security relationships** and export an SVG diagram.

## Lesson 9: The learning lab and simulation lab

**Goal:** learn Kubernetes concepts and test what-if changes.

**Learning Lab** (left rail) has 27 lessons across beginner, intermediate, and advanced levels. Pick one, then click **Start lesson**. Each lesson has eight parts: Concept, Example YAML, Live diagram, Resources, Execution flow, Experiment, Knowledge check, and Practical challenge. Click **Mark part complete** as you go, and **Next** to move on. The overall progress bar shows how far you have got. Progress saves only lesson, part, and answer IDs.

![The Learning Lab](media/learning-lab.png)
![Working through a lesson](media/demo-learning.png)

**Simulation Lab** runs analytical scenarios on your current YAML: Replica scaling, Pod failure, Scheduling, Networking, Storage, and Configuration errors. Every result is labelled **Simulated**. Your YAML is never changed and nothing is claimed about a live cluster. Each result draws a before-and-after diagram, and the text list is under **Resources and relationships as a list**.

![The Simulation Lab](media/simulation-lab.png)

**Try this:** in Simulation Lab, choose **Replica scaling**, pick the storefront Deployment, set **Desired replicas** to 5, and read the ordered steps.

## Lesson 10: Connect to a cluster, read-only

**Goal:** see real, observed resources next to your desired YAML.

This needs the cluster helper, which is **off by default**. It only does discovery, Get, List, and Watch. It never reads Secret resources and never writes.

Enable it:

- From source (needs Go): `npm run cluster:dev -- --host 127.0.0.1 --port 5173`.
- With Docker: add `-e K8SCNVS_ENABLE_CLUSTER_HELPER=1`. Inside a container, `127.0.0.1` means the container, so a kubeconfig that points at a host `127.0.0.1` port (as kind creates) will not be reachable. Use the from-source helper for local kind clusters.

### A kind walk-through

Requirements, per [KIND.md](KIND.md): Docker running with cgroup v2 (`docker info --format '{{.CgroupVersion}}'` must print `2`), plus `kind` and `kubectl`.

1. Create a cluster: `kind create cluster --name k8scnvs-demo`
2. Put something in it: `kubectl --context kind-k8scnvs-demo create namespace boutique`, then `kubectl --context kind-k8scnvs-demo apply -f testdata/folder`
3. Save the kubeconfig outside the repository: `kind get kubeconfig --name k8scnvs-demo > ../k8scnvs-kind.yaml`
4. Start `npm run cluster:dev -- --host 127.0.0.1 --port 5173` and open the printed URL.
5. Import `testdata/folder` as your desired state.
6. Open **Cluster Explorer**. Wait for "Helper connected" in the header. Click **Choose kubeconfig** and pick `k8scnvs-kind.yaml`. You should see "Loaded 1 context without storing the kubeconfig."
7. Choose the context and click **Read cluster snapshot**.
8. Click **Start watch**. Change something with `kubectl`, for example `kubectl --context kind-k8scnvs-demo scale deployment storefront -n boutique --replicas=2`. The observed graph and the drift table update.
9. Click **Stop watch**, then **Disconnect**. Delete the cluster with `kind delete cluster --name k8scnvs-demo` and delete the kubeconfig file.

![Cluster Explorer](media/cluster-explorer.png)
![A live watch updating drift](media/demo-cluster-watch.png)

The drift table shows one of six states per resource: `matching`, `modified`, `desired-only`, `observed-only`, `stale`, or `unknown`. Values are omitted, only field paths are shown.

The repository's automated check (`npm run test:kind`) creates and deletes its own cluster. Do not run it while you have other kind clusters you care about.

### Manual token login

For a cluster you do not have a safe kubeconfig for, click **Manual token** and fill in API server URL, CA certificate (PEM), ServiceAccount token, and an optional namespace. Click **Connect with token**. Create a short-lived token with `kubectl create token`. The RBAC example is in [CLUSTER_CREDENTIALS.md](CLUSTER_CREDENTIALS.md).

### GKE and EKS exec plugins (NOT VERIFIED)

Kubeconfigs that call `gke-gcloud-auth-plugin` or `aws eks get-token` are rejected at first. In that case, k8scnvs prepares a plan and shows a **Confirm cloud credential plugin** dialog with the provider, API server, exact command, and arguments. Nothing has run yet. Click **Confirm and read snapshot** to allow it for that context, or **Cancel cloud exec**. This path is tested only with fake plugins. **Real GKE and EKS are NOT VERIFIED.** The container image has no cloud CLIs.

**Try this:** with the watch running, delete a Pod with `kubectl` and watch it reappear.

## Lesson 11: AI explain (optional)

**Goal:** ask a model about a drift entry, with full control over what is sent.

AI is off unless the cluster helper starts with both a provider and a model. **Live AI is NOT VERIFIED:** the code path is tested with fixtures only.

Local with Ollama (nothing leaves your machine):

```sh
K8SCNVS_AI_PROVIDER=ollama K8SCNVS_AI_MODEL=llama3.2 \
  npm run cluster:dev -- --host 127.0.0.1 --port 5173
```

Ollama must be listening on `http://127.0.0.1:11434`, and `K8SCNVS_AI_API_KEY` must not be set.

With OpenAI, set `K8SCNVS_AI_PROVIDER=openai`, `K8SCNVS_AI_MODEL` to a model you have access to, and `K8SCNVS_AI_API_KEY` in your own shell. The destination is fixed at `https://api.openai.com:443`. Never put the key in a file or a command you share.

Then, in Cluster Explorer after a snapshot:

1. Find the **Grounded AI assistant** panel. It shows the provider, the destination, and "Local processing" or "Remote processing".
2. Tick up to 8 drift entries under **Drift entries for AI context**.
3. Type a question (up to 2048 bytes).
4. Read **Exact serialized AI context**. This is exactly what will be sent. Resource data is redacted: secret-like keys and values, kubeconfigs, tokens, and PEM material are removed.
5. Tick the consent box, which names the provider and destination, and click **Send to AI**.

![The AI consent step](media/ai-consent.png)
![Asking the AI about drift](media/demo-ai.png)

Consent is needed for every request. The answer is labelled **NOT VERIFIED**. The AI has no tools and cannot change your project or your cluster.

**Try this:** pick one `modified` drift entry and ask "What could cause this difference?"

## Where next

- [User guide](USER_GUIDE.md): every feature and limit.
- [Troubleshooting](TROUBLESHOOTING.md): common problems.
- [Container docs](CONTAINER.md) and [deployment](DEPLOYMENT.md): running it for real.
