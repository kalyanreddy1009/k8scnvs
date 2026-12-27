// SPDX-License-Identifier: AGPL-3.0-only
import { podKind } from './kinds/pod'
import { deploymentKind } from './kinds/deployment'
import { replicasetKind } from './kinds/replicaset'
import { statefulsetKind } from './kinds/statefulset'
import { daemonsetKind } from './kinds/daemonset'
import { jobKind } from './kinds/job'
import { cronjobKind } from './kinds/cronjob'
import { serviceKind } from './kinds/service'
import { ingressKind } from './kinds/ingress'
import { networkpolicyKind } from './kinds/networkpolicy'
import { endpointsliceKind } from './kinds/endpointslice'
import { configmapKind } from './kinds/configmap'
import { secretKind } from './kinds/secret'
import { resourcequotaKind } from './kinds/resourcequota'
import { limitrangeKind } from './kinds/limitrange'
import { persistentvolumeKind } from './kinds/persistentvolume'
import { persistentvolumeclaimKind } from './kinds/persistentvolumeclaim'
import { storageclassKind } from './kinds/storageclass'
import { volumeattachmentKind } from './kinds/volumeattachment'
import { serviceaccountKind } from './kinds/serviceaccount'
import { roleKind } from './kinds/role'
import { rolebindingKind } from './kinds/rolebinding'
import { clusterroleKind } from './kinds/clusterrole'
import { clusterrolebindingKind } from './kinds/clusterrolebinding'
import { horizontalpodautoscalerKind } from './kinds/horizontalpodautoscaler'
import { poddisruptionbudgetKind } from './kinds/poddisruptionbudget'
import { priorityclassKind } from './kinds/priorityclass'
import { nodeKind } from './kinds/node'
import { namespaceKind } from './kinds/namespace'
import { customresourcedefinitionKind } from './kinds/customresourcedefinition'
import { runtimeclassKind } from './kinds/runtimeclass'
import { gatewayKind } from './kinds/gateway'
import { httprouteKind } from './kinds/httproute'
import { grpcrouteKind } from './kinds/grpcroute'
import { tcprouteKind } from './kinds/tcproute'
import { tlsrouteKind } from './kinds/tlsroute'
import { udprouteKind } from './kinds/udproute'
import { referencegrantKind } from './kinds/referencegrant'
import { fleetKinds } from './kinds/platform/fleet'
import { argocdKinds } from './kinds/platform/argocd'
import { clusterApiKinds } from './kinds/platform/clusterApi'
import { fluxKinds } from './kinds/platform/flux'
import { prometheusKinds } from './kinds/platform/prometheus'
import { istioKinds } from './kinds/platform/istio'
import { addonKinds } from './kinds/platform/addons'
import { apiGroup } from './model'
import type { ResourceKindModule } from './kinds/shared'

export const kindRegistry = new Map<string, ResourceKindModule>([
  ['/Pod', podKind],
  ['apps/Deployment', deploymentKind],
  ['apps/ReplicaSet', replicasetKind],
  ['apps/StatefulSet', statefulsetKind],
  ['apps/DaemonSet', daemonsetKind],
  ['batch/Job', jobKind],
  ['batch/CronJob', cronjobKind],
  ['/Service', serviceKind],
  ['networking.k8s.io/Ingress', ingressKind],
  ['networking.k8s.io/NetworkPolicy', networkpolicyKind],
  ['discovery.k8s.io/EndpointSlice', endpointsliceKind],
  ['/ConfigMap', configmapKind],
  ['/Secret', secretKind],
  ['/ResourceQuota', resourcequotaKind],
  ['/LimitRange', limitrangeKind],
  ['/PersistentVolume', persistentvolumeKind],
  ['/PersistentVolumeClaim', persistentvolumeclaimKind],
  ['storage.k8s.io/StorageClass', storageclassKind],
  ['storage.k8s.io/VolumeAttachment', volumeattachmentKind],
  ['/ServiceAccount', serviceaccountKind],
  ['rbac.authorization.k8s.io/Role', roleKind],
  ['rbac.authorization.k8s.io/RoleBinding', rolebindingKind],
  ['rbac.authorization.k8s.io/ClusterRole', clusterroleKind],
  ['rbac.authorization.k8s.io/ClusterRoleBinding', clusterrolebindingKind],
  ['autoscaling/HorizontalPodAutoscaler', horizontalpodautoscalerKind],
  ['policy/PodDisruptionBudget', poddisruptionbudgetKind],
  ['scheduling.k8s.io/PriorityClass', priorityclassKind],
  ['/Node', nodeKind],
  ['/Namespace', namespaceKind],
  ['apiextensions.k8s.io/CustomResourceDefinition', customresourcedefinitionKind],
  ['node.k8s.io/RuntimeClass', runtimeclassKind],
  ['gateway.networking.k8s.io/Gateway', gatewayKind],
  ['gateway.networking.k8s.io/HTTPRoute', httprouteKind],
  ['gateway.networking.k8s.io/GRPCRoute', grpcrouteKind],
  ['gateway.networking.k8s.io/TCPRoute', tcprouteKind],
  ['gateway.networking.k8s.io/TLSRoute', tlsrouteKind],
  ['gateway.networking.k8s.io/UDPRoute', udprouteKind],
  ['gateway.networking.k8s.io/ReferenceGrant', referencegrantKind],
  ...fleetKinds,
  ...argocdKinds,
  ...clusterApiKinds,
  ...fluxKinds,
  ...prometheusKinds,
  ...istioKinds,
  ...addonKinds,
])

export function getKindModule(apiVersion: string, kind: string): ResourceKindModule | undefined {
  return kindRegistry.get(`${apiGroup(apiVersion)}/${kind}`)
}
