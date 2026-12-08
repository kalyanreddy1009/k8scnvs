#!/bin/sh
set -eu

# Node is PID 1, so Docker's SIGTERM reaches its helper-cleanup handler directly.
exec node /app/server/production-server.mjs
