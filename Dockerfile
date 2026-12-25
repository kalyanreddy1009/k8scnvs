# syntax=docker/dockerfile:1

FROM node:26-bookworm-slim@sha256:c54438ba7af5c051f986abcbd084d07111a0c442343f3c27941806a4dddcb57c AS app-build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY index.html tsconfig.json tsconfig.app.json tsconfig.node.json vite.config.ts vite.helper.ts ./
COPY welcome ./welcome
COPY public ./public
COPY src ./src
# Shown in the About dialog. The release workflow passes it; other builds say "Development build".
ARG K8SCNVS_VERSION=""
RUN K8SCNVS_VERSION="$K8SCNVS_VERSION" npm run build

FROM golang:1.27.4-bookworm@sha256:ce59b41415e2524ae99926fe1f37ce48ba8c194dcbd2a56a65436cdcefa2bd34 AS helper-build
WORKDIR /src/helper
COPY helper/go.mod helper/go.sum ./
RUN go mod download
COPY helper/cmd ./cmd
COPY helper/internal ./internal
RUN mkdir -p /out && \
    CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/ \
      ./cmd/k8scnvs-helper ./cmd/k8scnvs-cluster-helper

FROM node:26-bookworm-slim@sha256:c54438ba7af5c051f986abcbd084d07111a0c442343f3c27941806a4dddcb57c AS runtime
LABEL org.opencontainers.image.title="k8scnvs" \
      org.opencontainers.image.licenses="AGPL-3.0-only" \
      org.opencontainers.image.source="https://github.com/kalyanreddy1009/k8scnvs"
ENV NODE_ENV=production
WORKDIR /app
COPY --from=app-build /app/dist ./dist
COPY --from=helper-build /out ./helpers
COPY scripts/production-server.mjs scripts/render-helper-flag.mjs ./server/
COPY --chmod=755 docker/entrypoint.sh ./entrypoint.sh
USER node
EXPOSE 8080
STOPSIGNAL SIGTERM
ENTRYPOINT ["/app/entrypoint.sh"]
