// SPDX-License-Identifier: AGPL-3.0-only
import { displayName, isRecord } from './model'
import { toSimulationGraph } from './workloadSimulation'
import type { AnalysisResult, NormalizedResource } from './model'
import type { SimulationResult, SimulationStep } from './simulationTypes'

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []
}

function mountEvidence(claim: NormalizedResource, resources: NormalizedResource[]): string[] {
  const evidence: string[] = []
  for (const pod of resources.filter((resource) => resource.kind === 'Pod' && resource.namespace === claim.namespace)) {
    const volumes = Array.isArray(pod.spec.volumes) ? pod.spec.volumes : []
    for (const volume of volumes) {
      if (!isRecord(volume) || !isRecord(volume.persistentVolumeClaim) || volume.persistentVolumeClaim.claimName !== claim.name) continue
      const containers = Array.isArray(pod.spec.containers) ? pod.spec.containers : []
      for (const container of containers) {
        if (!isRecord(container)) continue
        const mounts = Array.isArray(container.volumeMounts) ? container.volumeMounts : []
        for (const mount of mounts) {
          if (isRecord(mount) && mount.name === volume.name) {
            evidence.push(`Pod "${displayName(pod)}" mounts volume "${String(volume.name)}" at ${String(mount.mountPath)}`)
          }
        }
      }
    }
  }
  return evidence
}

export function simulateStorage(analysis: AnalysisResult, resourceId?: string): SimulationResult {
  const graph = toSimulationGraph(analysis.graph)
  const claim = resourceId
    ? analysis.resources.find((resource) => resource.id === resourceId && resource.kind === 'PersistentVolumeClaim')
    : analysis.resources.find((resource) => resource.kind === 'PersistentVolumeClaim')
  if (!claim) {
    const steps: SimulationStep[] = [{
      id: 'claim', title: 'Claim binding', status: 'blocked',
      explanation: `not found in this project: PersistentVolumeClaim "${resourceId ?? 'default selection'}".`,
      evidence: ['Choose a declared PVC.'],
    }]
    return { scenario: 'storage', label: 'Simulated', summary: 'Simulated storage is blocked because the claim is missing.', graph, steps, sourceResourceId: resourceId }
  }

  const volumeName = typeof claim.spec.volumeName === 'string' && claim.spec.volumeName !== '' ? claim.spec.volumeName : undefined
  const volume = volumeName
    ? analysis.resources.find((resource) => resource.kind === 'PersistentVolume' && resource.name === volumeName)
    : undefined
  const className = typeof claim.spec.storageClassName === 'string' && claim.spec.storageClassName !== '' ? claim.spec.storageClassName : undefined
  const storageClass = className
    ? analysis.resources.find((resource) => resource.kind === 'StorageClass' && resource.name === className)
    : undefined
  const claimRefMatches = !volume || (isRecord(volume.spec.claimRef) && volume.spec.claimRef.name === claim.name &&
    (volume.spec.claimRef.namespace === undefined || volume.spec.claimRef.namespace === claim.namespace))
  const bound = Boolean(volumeName && volume && claimRefMatches)
  const bindingMissing = Boolean(volumeName && !volume) || !claimRefMatches
  const classMissing = Boolean(className && !storageClass)
  const accessModes = stringArray(claim.spec.accessModes)
  const mounts = mountEvidence(claim, analysis.resources)
  const steps: SimulationStep[] = [
    {
      id: 'binding', title: 'Claim binding', status: bound ? 'expected' : bindingMissing ? 'blocked' : 'unknown',
      explanation: bound
        ? `Claim "${displayName(claim)}" explicitly names PersistentVolume "${volume!.name}" and its claimRef agrees.`
        : volumeName && !volume
          ? `not found in this project: PersistentVolume "${volumeName}".`
          : !claimRefMatches
            ? `PersistentVolume "${volume!.name}" has a claimRef for a different claim.`
            : 'No volumeName is declared; dynamic provisioning or later binding remains unknown.',
      evidence: bound ? [`spec.volumeName: ${volumeName}`, `Reclaim policy: ${String(volume!.spec.persistentVolumeReclaimPolicy ?? 'not declared')}`] : ['No successful binding is asserted.'],
    },
    {
      id: 'class', title: 'StorageClass', status: classMissing ? 'blocked' : storageClass ? 'expected' : 'unknown',
      explanation: classMissing
        ? `not found in this project: StorageClass "${className}".`
        : storageClass
          ? `StorageClass "${storageClass.name}" is declared with provisioner "${String(storageClass.raw.provisioner ?? 'not declared')}".`
          : 'No StorageClass is named; the existence of a default class and provisioning behavior remain unknown.',
      evidence: storageClass ? [`Provisioner: ${String(storageClass.raw.provisioner ?? 'not declared')}`] : ['No provisioner call is made.'],
    },
    {
      id: 'mounts', title: 'Access and mounting', status: accessModes.length > 0 && mounts.length > 0 ? 'expected' : 'unknown',
      explanation: 'Access modes and mount paths describe intended use; they do not prove attachment, mounting, or data availability.',
      evidence: [
        ...(accessModes.length > 0 ? [`Access modes: ${accessModes.join(', ')}`] : ['No access modes declared.']),
        ...(mounts.length > 0 ? mounts : ['No matching Pod volumeMount was found.']),
      ],
    },
    {
      id: 'topology', title: 'Provisioning and topology', status: 'unknown',
      explanation: 'Dynamic provisioning, current binding status, CSI attachment, mount success, capacity, and topology constraints require live infrastructure and remain unknown.',
      evidence: ['No CSI or kubelet action is asserted.'],
    },
  ]
  return {
    scenario: 'storage', label: 'Simulated',
    summary: bound && !classMissing
      ? `Simulated storage: declared binding intent matches PersistentVolume "${volume!.name}" for PersistentVolumeClaim "${displayName(claim)}"; live binding, provisioning, attachment, and mounting remain unknown.`
      : `Simulated storage for PersistentVolumeClaim "${displayName(claim)}" is blocked or incomplete; live binding and mounting are not inferred.`,
    graph, steps, sourceResourceId: claim.id,
  }
}
