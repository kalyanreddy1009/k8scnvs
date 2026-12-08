# Real kind verification

Run these commands from the repository root. The managed check uses only the installed Node.js, Go, kind, and Docker tools; it does not install anything.

## Prerequisites

- Docker Desktop (or another Docker daemon compatible with kind) must be running.
- The Docker engine must use **cgroup v2**. Check it with:

  ```sh
  docker info
  docker info --format '{{.CgroupVersion}}'
  ```

  The second command must print `2`. Do not use `failCgroupV1=false` or any equivalent bypass. Fix the Docker/WSL cgroup configuration instead.

- `kind`, `go`, and `node` must be on `PATH`.
- The final cleanup assertion requires `kind get clusters` to be empty. Use a dedicated environment with no unrelated kind clusters to preserve.

If Docker is stopped, a reviewer may start Docker Desktop normally and wait for `docker info` to succeed before running the check. On a standard Windows installation:

```powershell
Start-Process 'C:\Program Files\Docker\Docker\Docker Desktop.exe'
```

A reviewer must not shut down WSL, restart Docker, or change cgroup configuration without coordinating that disruption with the user. In particular, changing `.wslconfig` and running `wsl --shutdown` are not implicit prerequisites for this test; they are needed only when repairing an approved cgroup configuration.

## Reproducible create/check/delete lifecycle

```sh
npm run test:kind
```

This is equivalent to:

```sh
node scripts/kind-m6.mjs
```

The launcher performs these steps:

1. Checks `docker info` without printing daemon details, then refuses to proceed if any kind cluster already exists. This prevents the managed lifecycle from deleting an unrelated cluster with the same name.
2. Creates `kubecanvas-m6` with the pinned image and waits for readiness:

   ```sh
   kind create cluster --name kubecanvas-m6 --image kindest/node:v1.37.0@sha256:a1ed56cfb0e7b93589bdf97c8cd566405a265939e3620fc4f5de89adff580ae5 --wait 3m
   ```

3. Runs the real checker:

   ```sh
   cd helper && go run ./cmd/kind-check
   ```

4. Once creation has been attempted, a `finally` path on success, failure, or interrupt deletes that cluster and verifies that no kind clusters remain. A preflight failure before creation does not delete anything:

   ```sh
   kind delete cluster --name kubecanvas-m6
   kind get clusters
   ```

A successful run prints the checker's eight `PASS` lines followed by `No kind clusters found.` Lifecycle stdout/stderr is suppressed; failures report only a fixed stage and exit status. Kubeconfigs, tokens, Secret contents, and raw command logs are never printed. A checker failure status is preserved, and cleanup still runs. There is no keep-cluster environment option.

## Checker against a pre-created cluster

To control creation separately, run the same pinned creation command above, then:

```sh
npm run test:kind:existing
```

This remains exactly:

```sh
cd helper && go run ./cmd/kind-check
```

It is the only npm path that does not invoke the automatic lifecycle launcher and does not auto-create a cluster. The current checker itself still removes its test resources and requests deletion of `kubecanvas-m6`, so this is **not** a keep-cluster mode. If it exits before cleanup, use the manual delete and `kind get clusters` commands above. Never point either path at an unrelated cluster that must be preserved.
