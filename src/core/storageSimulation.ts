// SPDX-License-Identifier: AGPL-3.0-only
import { displayName, isRecord } from './model'
import { workloadPod } from './schedulingSimulation'
import { toSimulationGraph } from './workloadSimulation'
import type { AnalysisResult, NormalizedResource } from './model'
import type { SimulationResult, SimulationStep } from './simulationTypes'

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : []
}

function mountEvidence(claim: NormalizedResource, resources: NormalizedResource[]): string[] {
  const evidence: string[] = []
  for (const workload of resources.filter((resource) => resource.namespace === claim.namespace)) {
    const pod = workloadPod(workload)
    const volumes = Array.isArray(pod.spec.volumes) ? pod.spec.volumes : []
    for (const volume of volumes) {
      if (!isRecord(volume) || !isRecord(volume.persistentVolumeClaim) || volume.persistentVolumeClaim.claimName !== claim.name) continue
      const containers = Array.isArray(pod.spec.containers) ? pod.spec.containers : []
      for (const container of containers) {
        if (!isRecord(container)) continue
        const mounts = Array.isArray(container.volumeMounts) ? container.volumeMounts : []
        for (const mount of mounts) {
          if (isRecord(mount) && mount.name === volume.name) {
            evidence.push(`${workload.kind} "${displayName(workload)}" mounts volume "${String(volume.name)}" at ${String(mount.mountPath)}`)
          }
        }
      }
    }
  }
  return evidence
}

/** Why Kubernetes would never bind this pair, or undefined. It compares them only while the volume is not reserved. */
function bindingMismatch(claim: NormalizedResource, volume: NormalizedResource, accessModes: string[]): string | undefined {
  if (isRecord(volume.spec.claimRef)) return undefined
  const volumeClass = typeof volume.spec.storageClassName === 'string' ? volume.spec.storageClassName : ''
  const claimClass = claim.spec.storageClassName
  if (typeof claimClass === 'string' && claimClass !== volumeClass) {
    return `PersistentVolume "${volume.name}" has storage class "${volumeClass}", but the claim asks for class "${claimClass}", so they never bind.`
  }
  const offered = stringArray(volume.spec.accessModes)
  const refused = accessModes.filter((mode) => !offered.includes(mode))
  if (offered.length > 0 && refused.length > 0) {
    return `PersistentVolume "${volume.name}" does not offer access mode ${refused.join(', ')}, so the claim never binds.`
  }
  return undefined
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
    return { scenario: 'storage', label: 'Simulated', summary: resourceId ? 'Simulated storage is blocked because the claim is missing.' : 'Simulated storage has no PersistentVolumeClaim to evaluate.', graph, steps, sourceResourceId: resourceId }
  }

  const volumeName = typeof claim.spec.volumeName === 'string' && claim.spec.volumeName !== '' ? claim.spec.volumeName : undefined
  const volume = volumeName
    ? analysis.resources.find((resource) => resource.kind === 'PersistentVolume' && resource.name === volumeName)
    : undefined
  const className = typeof claim.spec.storageClassName === 'string' && claim.spec.storageClassName !== '' ? claim.spec.storageClassName : undefined
  const storageClass = className
    ? analysis.resources.find((resource) => resource.kind === 'StorageClass' && resource.name === className)
    : undefined
  // A volume without a claimRef is free: Kubernetes fills it in when the claim binds.
  const claimRefMatches = !isRecord(volume?.spec.claimRef) || (volume.spec.claimRef.name === claim.name &&
    (volume.spec.claimRef.namespace === undefined || volume.spec.claimRef.namespace === claim.namespace))
  const classMissing = Boolean(className && !storageClass)
  const provisioningOff = claim.spec.storageClassName === ''
  const accessModes = stringArray(claim.spec.accessModes)
  const mismatch = volume ? bindingMismatch(claim, volume, accessModes) : undefined
  const bound = Boolean(volume && claimRefMatches && !mismatch)
  const bindingMissing = Boolean(volumeName && !bound)
  const mounts = mountEvidence(claim, analysis.resources)
  const steps: SimulationStep[] = [
    {
      id: 'binding', title: 'Claim binding', status: bound ? 'expected' : bindingMissing ? 'blocked' : 'unknown',
      explanation: bound
        ? `Claim "${displayName(claim)}" explicitly names PersistentVolume "${volume!.name}", ${isRecord(volume!.spec.claimRef) ? 'and its claimRef agrees' : 'which is not reserved for another claim'}.`
        : volumeName && !volume
          ? `not found in this project: PersistentVolume "${volumeName}".`
          : !claimRefMatches
            ? `PersistentVolume "${volume!.name}" has a claimRef for a different claim.`
            : mismatch
              ? mismatch
            : provisioningOff
              ? 'No volumeName is declared and the empty storageClassName turns dynamic provisioning off, so the claim waits for a matching existing volume.'
              : 'No volumeName is declared; dynamic provisioning or later binding remains unknown.',
      evidence: bound ? [`spec.volumeName: ${volumeName}`, `Reclaim policy: ${String(volume!.spec.persistentVolumeReclaimPolicy ?? 'not declared')}`] : ['No successful binding is asserted.'],
    },
    {
      id: 'class', title: 'StorageClass', status: storageClass ? 'expected' : 'unknown',
      explanation: classMissing
        ? `not found in this project: StorageClass "${className}". A cluster often provides its own classes, so this is not proof of a problem.`
        : storageClass
          ? `StorageClass "${storageClass.name}" is declared with provisioner "${String(storageClass.raw.provisioner ?? 'not declared')}".`
          : provisioningOff
            ? 'The empty storageClassName asks for a volume without a class and turns dynamic provisioning off.'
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
    summary: bound
      ? `Simulated storage: declared binding intent matches PersistentVolume "${volume!.name}" for PersistentVolumeClaim "${displayName(claim)}"; live binding, provisioning, attachment, and mounting remain unknown.`
      : !bindingMissing
        ? `Simulated storage: PersistentVolumeClaim "${displayName(claim)}" names no volume, so ${provisioningOff ? 'it needs a matching existing volume; binding remains' : 'binding and provisioning are left to the cluster and remain'} unknown.`
        : `Simulated storage for PersistentVolumeClaim "${displayName(claim)}" is blocked or incomplete; live binding and mounting are not inferred.`,
    graph, steps, sourceResourceId: claim.id,
  }
}
