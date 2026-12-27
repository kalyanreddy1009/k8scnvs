// SPDX-License-Identifier: AGPL-3.0-only
import { defineKind } from '../shared'
import { isRecord } from '../../model'
import { UNCHECKED_SCHEMA, entry, linkNamed, linkRef } from './lookup'
import type { NormalizedResource } from '../../model'
import type { ResourceKindModule, ResourceReference } from '../shared'

const CAPI = 'cluster.x-k8s.io'
const CONTROL_PLANE = 'controlplane.cluster.x-k8s.io'
const CAPI_VERSION = `${CAPI}/v1beta2`

/** Cluster API names its ClusterClass either as a string or as a reference with a name. */
function classNameOf(topology: unknown): unknown {
  if (!isRecord(topology)) return undefined
  if (typeof topology.class === 'string') return topology.class
  return isRecord(topology.classRef) ? topology.classRef.name : undefined
}

/** A Machine set or pool belongs to a Cluster and runs its infrastructure and bootstrap. */
function machineLinks(all: readonly NormalizedResource[], resource: NormalizedResource): ResourceReference[] {
  const template = isRecord(resource.spec.template) ? resource.spec.template : {}
  const templateSpec = isRecord(template.spec) ? template.spec : {}
  const bootstrap = isRecord(templateSpec.bootstrap) ? templateSpec.bootstrap : {}
  return [
    ...linkNamed(all, 'spec.clusterName', CAPI, 'Cluster', resource.namespace, resource.spec.clusterName, 'belongs to'),
    ...linkRef(all, 'spec.template.spec.infrastructureRef', templateSpec.infrastructureRef, resource.namespace, 'runs on'),
    ...linkRef(all, 'spec.template.spec.bootstrap.configRef', bootstrap.configRef, resource.namespace, 'starts with'),
  ]
}

const clusterKind = defineKind({
  apiVersion: CAPI_VERSION,
  kind: 'Cluster',
  summary: 'A workload cluster and the objects that make it up.',
  explanation: `Cluster API reconciles this cluster's control plane, infrastructure, and topology. ${UNCHECKED_SCHEMA}`,
  references: (resource, all = []) => {
    const ns = resource.namespace
    const spec = resource.spec
    const topology = isRecord(spec.topology) ? spec.topology : undefined
    const className = linkNamed(all, 'spec.topology.class', CAPI, 'ClusterClass', ns, classNameOf(topology), 'built from')
    return [
      ...linkRef(all, 'spec.controlPlaneRef', spec.controlPlaneRef, ns, 'controlled by'),
      ...linkRef(all, 'spec.infrastructureRef', spec.infrastructureRef, ns, 'runs on'),
      ...className,
    ]
  },
})

const machineDeploymentKind = defineKind({
  apiVersion: CAPI_VERSION,
  kind: 'MachineDeployment',
  summary: 'Rolls out a set of Machines from one template.',
  explanation: `Cluster API replaces its Machines when the template changes. ${UNCHECKED_SCHEMA}`,
  references: (resource, all = []) => machineLinks(all, resource),
})

const machineSetKind = defineKind({
  apiVersion: CAPI_VERSION,
  kind: 'MachineSet',
  summary: 'Keeps a fixed number of Machines running.',
  explanation: `Cluster API creates and removes Machines to match its replica count. ${UNCHECKED_SCHEMA}`,
  references: (resource, all = []) => machineLinks(all, resource),
})

const machinePoolKind = defineKind({
  apiVersion: CAPI_VERSION,
  kind: 'MachinePool',
  summary: 'Runs a pool of Machines managed by the infrastructure provider.',
  explanation: `Cluster API hands this pool of Machines to the infrastructure provider. ${UNCHECKED_SCHEMA}`,
  references: (resource, all = []) => machineLinks(all, resource),
})

const clusterClassKind = defineKind({
  apiVersion: CAPI_VERSION,
  kind: 'ClusterClass',
  summary: 'A reusable template for Cluster topologies.',
  explanation: `Cluster API builds each Cluster that uses this class from its templates. ${UNCHECKED_SCHEMA}`,
})

const kubeadmControlPlaneKind = defineKind({
  apiVersion: `${CONTROL_PLANE}/v1beta2`,
  kind: 'KubeadmControlPlane',
  summary: 'Runs the control plane machines of a cluster.',
  explanation: `Cluster API creates the control plane Machines from its machine template. ${UNCHECKED_SCHEMA}`,
  references: (resource, all = []) => {
    const template = isRecord(resource.spec.machineTemplate) ? resource.spec.machineTemplate : {}
    const templateSpec = isRecord(template.spec) ? template.spec : {}
    const path = 'spec.machineTemplate'
    return [
      ...linkRef(all, `${path}.infrastructureRef`, template.infrastructureRef, resource.namespace, 'runs on'),
      ...linkRef(all, `${path}.spec.infrastructureRef`, templateSpec.infrastructureRef, resource.namespace, 'runs on'),
    ]
  },
})

export const clusterApiKinds: ReadonlyArray<readonly [string, ResourceKindModule]> = [
  clusterKind, machineDeploymentKind, machineSetKind, machinePoolKind, clusterClassKind, kubeadmControlPlaneKind,
].map(entry)
