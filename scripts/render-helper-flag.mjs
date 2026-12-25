// SPDX-License-Identifier: AGPL-3.0-only

// The render helper is opt-in. K8SCNVS_ENABLE_M5_HELPER is the name used by earlier
// releases; it stays supported so existing `docker run` commands keep working.
export function renderHelperEnabled(env) {
  return env.K8SCNVS_ENABLE_RENDER_HELPER === '1' || env.K8SCNVS_ENABLE_M5_HELPER === '1'
}
