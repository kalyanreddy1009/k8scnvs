// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ChangeEvent, KeyboardEvent } from 'react'
import { parse } from 'yaml'
import { FileArchive, FolderUp, Play, Square } from 'lucide-react'
import { checkHelperHealth, HelperError, renderWithHelper } from '../rendering/client'
import type { RenderResult, RenderVirtualFile } from '../rendering/client'
import { analyzeRenderedDocuments, buildRenderComparison } from '../rendering/compare'
import { redactRenderedDocuments } from '../rendering/redact'
import type { AnalysisResult } from '../core'
import { useWorkspaceStore } from '../store/workspace'
import { HelperSetup } from './HelperSetup'
import { YamlInputEditor } from './YamlInputEditor'
import { RenderDiffGraph } from './RenderDiffGraph'
import '../styles/rendering.css'

type Renderer = 'helm' | 'kustomize'
interface RenderSnapshot {
  name: string
  analysis: AnalysisResult
  result: RenderResult
  variantId: string
}

const invalidRender = () => new HelperError(
  'RENDERED_MANIFESTS_INVALID',
  'The rendered documents are not valid Kubernetes resources. The current graph was preserved.',
  false,
)

function parent(path: string): string {
  const index = path.lastIndexOf('/')
  return index < 0 ? '' : path.slice(0, index)
}
function basename(path: string): string {
  return path.split('/').at(-1) ?? path
}
function isKustomization(path: string): boolean {
  return /^(?:kustomization\.ya?ml|kustomization)$/i.test(basename(path))
}
function defaultChart(files: RenderVirtualFile[]): { root: string; releaseName: string } {
  const candidates = files.filter((file) => basename(file.path) === 'Chart.yaml')
  const depth = Math.min(...candidates.map((file) => file.path.split('/').length))
  const chart = candidates.find((file) => file.path.split('/').length === depth)
  if (!chart) return { root: '', releaseName: 'release' }
  let releaseName = 'release'
  try {
    const value = parse(chart.source) as unknown
    if (value && typeof value === 'object' && 'name' in value && typeof value.name === 'string' && value.name.trim()) {
      releaseName = value.name.trim()
    }
  } catch {
    // Rendering returns the safe template diagnostic; structure inspection remains available.
  }
  return { root: parent(chart.path), releaseName }
}
function defaultOverlay(files: RenderVirtualFile[]): string {
  const candidates = files.filter((file) => isKustomization(file.path))
  const depth = Math.min(...candidates.map((file) => file.path.split('/').length))
  return parent(candidates.find((file) => file.path.split('/').length === depth)?.path ?? '')
}
function safeWarning(code: string): string {
  if (code.includes('REMOTE') || code.includes('NOT_DOWNLOADED')) {
    return 'Remote content was not downloaded; a vendored local copy was used where available.'
  }
  return `The renderer returned warning ${code}.`
}

export function HelmExplorer({ theme, onOpenArchitecture }: {
  theme: 'dark' | 'light'
  onOpenArchitecture: () => void
}) {
  const projectId = useWorkspaceStore((state) => state.projectId)
  const commitRenderedFiles = useWorkspaceStore((state) => state.commitRenderedFiles)
  const activateVariant = useWorkspaceStore((state) => state.activateVariant)
  const [renderer, setRenderer] = useState<Renderer>('helm')
  const [files, setFiles] = useState<RenderVirtualFile[]>([])
  const [root, setRoot] = useState('')
  const [releaseName, setReleaseName] = useState('release')
  const [namespace, setNamespace] = useState('default')
  const [kubeVersion, setKubeVersion] = useState('1.34.0')
  const [apiVersions, setApiVersions] = useState('apps/v1')
  const [valuesFiles, setValuesFiles] = useState<string[]>([])
  const [editFile, setEditFile] = useState('')
  const [configurationName, setConfigurationName] = useState('base')
  const [snapshots, setSnapshots] = useState<Record<string, RenderSnapshot>>({})
  const [currentName, setCurrentName] = useState('')
  const [compareFrom, setCompareFrom] = useState('')
  const [compareTo, setCompareTo] = useState('')
  const [comparisonPair, setComparisonPair] = useState<{ from: string; to: string } | null>(null)
  const [helperState, setHelperState] = useState<'checking' | 'ready' | 'unavailable'>('checking')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  const renderSequence = useRef(0)
  const inputSequence = useRef(0)
  const headingRef = useRef<HTMLHeadingElement | null>(null)

  useEffect(() => {
    let current = true
    void checkHelperHealth().then(() => {
      if (current) setHelperState('ready')
    }).catch(() => {
      if (current) setHelperState('unavailable')
    })
    return () => { current = false }
  }, [projectId])

  useEffect(() => () => {
    renderSequence.current += 1
    abortRef.current?.abort()
  }, [])

  async function recheckHelper() {
    await checkHelperHealth()
    setHelperState('ready')
    // The panel and its button are gone now, so keyboard focus needs a new home.
    headingRef.current?.focus()
  }

  const overlays = useMemo(() => files.filter((file) => isKustomization(file.path)).map((file) => parent(file.path)), [files])
  const editableFiles = useMemo(() => files.filter((file) => {
    if (renderer === 'kustomize') return /\.ya?ml$/i.test(file.path)
    return parent(file.path) === root && /^values.*\.ya?ml$/i.test(basename(file.path))
  }), [files, renderer, root])
  const current = snapshots[currentName]
  const comparison = useMemo(() => {
    if (!comparisonPair) return null
    const previous = snapshots[comparisonPair.from]
    const next = snapshots[comparisonPair.to]
    return previous && next ? buildRenderComparison(previous.analysis, next.analysis) : null
  }, [comparisonPair, snapshots])

  function rendererTabKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const next: Renderer = event.key === 'Home'
      ? 'helm'
      : event.key === 'End'
        ? 'kustomize'
        : renderer === 'helm' ? 'kustomize' : 'helm'
    switchRenderer(next)
    document.getElementById(`renderer-tab-${next}`)?.focus()
  }

  function switchRenderer(next: Renderer) {
    if (next === renderer) return
    inputSequence.current += 1
    renderSequence.current += 1
    abortRef.current?.abort()
    setBusy(false)
    setRenderer(next)
    setFiles([])
    setRoot('')
    setValuesFiles([])
    setEditFile('')
    setSnapshots({})
    setCurrentName('')
    setComparisonPair(null)
    setNotice(null)
    setError(null)
  }

  function acceptFiles(imported: RenderVirtualFile[]) {
    const chart = defaultChart(imported)
    const overlay = defaultOverlay(imported)
    setFiles(imported)
    setRoot(renderer === 'helm' ? chart.root : overlay)
    setReleaseName(chart.releaseName)
    setValuesFiles([])
    const initialEdit = renderer === 'helm'
      ? imported.find((file) => parent(file.path) === chart.root && /^values.*\.ya?ml$/i.test(basename(file.path)))?.path
      : imported.find((file) => isKustomization(file.path) && parent(file.path) === overlay)?.path
    setEditFile(initialEdit ?? '')
    setConfigurationName('base')
    setSnapshots({})
    setCurrentName('')
    setComparisonPair(null)
    setNotice(`Imported ${imported.length} local source files. Original project source is unchanged until a render succeeds.`)
    setError(null)
  }

  async function importFolder(event: ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.target.files ?? [])
    event.target.value = ''
    if (selected.length === 0) return
    const sequence = ++inputSequence.current
    setBusy(true)
    try {
      const { readRenderFolder } = await import('../ingestion/renderFiles')
      const imported = await readRenderFolder(selected)
      if (sequence === inputSequence.current) acceptFiles(imported)
    } catch (reason) {
      if (sequence === inputSequence.current) setError(reason instanceof Error ? reason.message : 'The folder could not be imported.')
    } finally {
      if (sequence === inputSequence.current) setBusy(false)
    }
  }

  async function importArchive(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    const sequence = ++inputSequence.current
    setBusy(true)
    try {
      const { readRenderArchiveFile } = await import('../ingestion/renderFiles')
      const imported = await readRenderArchiveFile(file)
      if (sequence === inputSequence.current) acceptFiles(imported)
    } catch (reason) {
      if (sequence === inputSequence.current) setError(reason instanceof Error ? reason.message : 'The archive could not be imported.')
    } finally {
      if (sequence === inputSequence.current) setBusy(false)
    }
  }

  async function render() {
    if (!root || busy) {
      if (!root) setError(`Import a ${renderer === 'helm' ? 'chart with Chart.yaml' : 'configuration with a kustomization file'} first.`)
      return
    }
    const sequence = ++renderSequence.current
    const controller = new AbortController()
    abortRef.current = controller
    setBusy(true)
    setError(null)
    setNotice(null)
    setComparisonPair(null)
    try {
      const name = configurationName.trim() || 'base'
      const result = await renderWithHelper(renderer === 'helm' ? {
        files,
        helm: {
          root,
          releaseName,
          namespace,
          kubeVersion,
          apiVersions: apiVersions.split(',').map((value) => value.trim()).filter(Boolean),
          valuesFiles: valuesFiles.map((file) => root !== '.' && file.startsWith(`${root}/`) ? file.slice(root.length + 1) : file),
        },
      } : { files, kustomize: { root } }, controller.signal)
      if (sequence !== renderSequence.current) return
      const documents = redactRenderedDocuments(result.documents)
      const analysis = analyzeRenderedDocuments(documents)
      if (!analysis.valid) throw invalidRender()
      const variantId = commitRenderedFiles({
        variantId: snapshots[name]?.variantId,
        name: `${renderer === 'helm' ? 'Helm' : 'Kustomize'}: ${name}`,
        allowEmpty: true,
        files: analysis.resources.length === 0
          ? [{ fileName: 'rendered/empty.yaml', source: '# Intentionally empty rendered configuration\n' }]
          : documents.map(({ fileName, source }) => ({ fileName, source })),
      })
      if (!variantId) throw invalidRender()
      const snapshot = { name, analysis, result: { ...result, documents }, variantId }
      setSnapshots((existing) => ({ ...existing, [name]: snapshot }))
      if (currentName && currentName !== name) {
        setCompareFrom(currentName)
        setCompareTo(name)
      } else {
        setCompareFrom(name)
        setCompareTo(name)
      }
      setCurrentName(name)
      setNotice(`Rendered ${analysis.resources.length} resources with the official ${renderer} SDK.`)
    } catch (reason) {
      if (controller.signal.aborted || (reason instanceof DOMException && reason.name === 'AbortError')) {
        setNotice('Render cancelled. The previous source and graph were preserved.')
      } else {
        setError(reason instanceof HelperError ? reason.message : 'Rendering failed safely. The current graph was preserved.')
      }
    } finally {
      if (sequence === renderSequence.current) {
        setBusy(false)
        abortRef.current = null
      }
    }
  }

  function cancel() {
    renderSequence.current += 1
    abortRef.current?.abort()
    abortRef.current = null
    setBusy(false)
    setNotice('Render cancelled. The previous source and graph were preserved.')
  }

  function openArchitecture() {
    if (!current) return
    activateVariant(current.variantId)
    onOpenArchitecture()
  }

  const folderLabel = renderer === 'helm' ? 'Choose Helm chart folder' : 'Choose Kustomize folder'
  const archiveLabel = renderer === 'helm' ? 'Choose Helm chart archive' : 'Choose Kustomize archive'
  return (
    <main className="render-workbench" data-helper={helperState} aria-label="Helm and Kustomize rendering workbench">
      <header className="render-heading">
        <div>
          <h1 ref={headingRef} tabIndex={-1}>Helm and Kustomize</h1>
          <p>Render local charts and overlays into the same redacted resource graph, without downloading remote dependencies or bases.</p>
        </div>
        <span className={`helper-status ${helperState}`}>
          {helperState === 'checking' ? 'Checking for the helper…' : helperState === 'ready' ? 'Helper connected' : 'Helper not running'}
        </span>
      </header>
      {helperState === 'unavailable' && (
        <HelperSetup
          title="Turn on the render helper"
          still="helm-100"
          status="Local rendering helper is unavailable. Start k8scnvs with the helper enabled."
          summary="Helm and Kustomize are Go libraries, so a small helper on your machine runs them. You can already import a chart below and read its files."
          benefits={[
            'Render a Helm chart folder or archive with your own values files.',
            'Render a Kustomize overlay from a local folder or archive.',
            'Compare two renders and open the result in Architecture Studio.',
          ]}
          docker="docker run --rm -p 127.0.0.1:8080:8080 -e K8SCNVS_ENABLE_RENDER_HELPER=1 docker.io/kalyanreddy1009/k8scnvs:latest"
          source="npm run helper:dev"
          privacy="Rendering runs on your machine, and nothing is downloaded."
          onCheckAgain={recheckHelper}
        />
      )}
      <div className="render-tabs" role="tablist" aria-label="Renderer">
        <button id="renderer-tab-helm" type="button" role="tab" aria-controls="renderer-panel" aria-selected={renderer === 'helm'} tabIndex={renderer === 'helm' ? 0 : -1} onKeyDown={rendererTabKeyDown} onClick={() => switchRenderer('helm')}>Helm charts</button>
        <button id="renderer-tab-kustomize" type="button" role="tab" aria-controls="renderer-panel" aria-selected={renderer === 'kustomize'} tabIndex={renderer === 'kustomize' ? 0 : -1} onKeyDown={rendererTabKeyDown} onClick={() => switchRenderer('kustomize')}>Kustomize</button>
      </div>
      <div className="render-layout" id="renderer-panel" role="tabpanel" aria-labelledby={`renderer-tab-${renderer}`}>
        <section className="render-configuration" aria-label="Render configuration">
          <div className="render-import-actions">
            <button className="button secondary" type="button" disabled={busy} onClick={() => document.getElementById('render-folder-input')?.click()}>
              <FolderUp size={15} aria-hidden="true" /> Import folder
            </button>
            <input id="render-folder-input" className="visually-hidden" tabIndex={-1} type="file" aria-label={folderLabel} webkitdirectory="" multiple onChange={(event) => void importFolder(event)} />
            <button className="button secondary" type="button" disabled={busy} onClick={() => document.getElementById('render-archive-input')?.click()}>
              <FileArchive size={15} aria-hidden="true" /> Import archive
            </button>
            <input id="render-archive-input" className="visually-hidden" tabIndex={-1} type="file" accept=".zip,.tgz,.tar,.tar.gz" aria-label={archiveLabel} onChange={(event) => void importArchive(event)} />
          </div>
          {files.length > 0 && (
            <>
              <details className="render-structure">
                <summary>Inspect {renderer === 'helm' ? 'chart' : 'configuration'} structure ({files.length} files)</summary>
                <ul>{files.map((file) => <li key={file.path}>{file.path}</li>)}</ul>
              </details>
              {renderer === 'helm' ? (
                <div className="render-form-grid">
                  <label>Release name<input value={releaseName} onChange={(event) => setReleaseName(event.target.value)} /></label>
                  <label>Namespace<input value={namespace} onChange={(event) => setNamespace(event.target.value)} /></label>
                  <label>Kubernetes version<input value={kubeVersion} onChange={(event) => setKubeVersion(event.target.value)} /></label>
                  <label>API versions<input value={apiVersions} onChange={(event) => setApiVersions(event.target.value)} /></label>
                </div>
              ) : (
                <label>Overlay<select aria-label="Overlay" value={root} onChange={(event) => {
                  setRoot(event.target.value)
                  const kustomization = files.find((file) => parent(file.path) === event.target.value && isKustomization(file.path))
                  if (kustomization) setEditFile(kustomization.path)
                }}>{overlays.map((overlay) => <option value={overlay} key={overlay}>{overlay}</option>)}</select></label>
              )}
              {renderer === 'helm' && (
                <fieldset className="values-overrides">
                  <legend>Values overrides</legend>
                  {editableFiles.map((file) => <label key={file.path}><input type="checkbox" checked={valuesFiles.includes(file.path)} onChange={(event) => {
                    setValuesFiles((existing) => event.target.checked ? [...existing, file.path] : existing.filter((path) => path !== file.path))
                  }} />{file.path}</label>)}
                </fieldset>
              )}
              <label>Configuration name<input value={configurationName} onChange={(event) => setConfigurationName(event.target.value)} /></label>
              <div className="render-actions">
                <button className="button primary" type="button" disabled={!root || busy} onClick={() => void render()}>
                  <Play size={15} aria-hidden="true" />{renderer === 'helm' ? 'Render chart' : 'Render overlay'}
                </button>
                {busy && <button className="button secondary" type="button" onClick={cancel}><Square size={14} aria-hidden="true" />Cancel render</button>}
              </div>
            </>
          )}
          {notice && <p className="render-notice" role="status">{notice}</p>}
          {error && <p className="render-error" role="alert">{error}</p>}
        </section>
        <section className="render-editor-panel" aria-label="Editable render sources">
          {editFile && files.some((file) => file.path === editFile) ? (
            <>
              <label>{renderer === 'helm' ? 'Values file to edit' : 'Source file to edit'}
                <select aria-label={renderer === 'helm' ? 'Values file to edit' : 'Source file to edit'} value={editFile} onChange={(event) => setEditFile(event.target.value)}>
                  {editableFiles.map((file) => <option value={file.path} key={file.path}>{file.path}</option>)}
                </select>
              </label>
              <YamlInputEditor modelKey={`${projectId}/${renderer}`} fileName={editFile} source={files.find((file) => file.path === editFile)?.source ?? ''} theme={theme} onChange={(source) => {
                setFiles((existing) => existing.map((file) => file.path === editFile ? { ...file, source } : file))
              }} />
            </>
          ) : <div className="empty-state"><strong>Import local source to inspect and edit it.</strong><p>Templates, values and patches stay separate from rendered manifests.</p></div>}
        </section>
      </div>
      {current && (
        <section className="render-results" aria-label="Render results">
          <strong>Rendered {current.analysis.resources.length} resources</strong>
          <span>Official {current.result.provenance.tool} SDK · declared configuration</span>
          {current.result.warnings.length > 0 && <ul className="render-warnings">{current.result.warnings.map((warning) => <li key={warning.code}>{safeWarning(warning.code)}</li>)}</ul>}
          <button className="button secondary" type="button" onClick={openArchitecture}>Open rendered architecture</button>
        </section>
      )}
      {Object.keys(snapshots).length >= 2 && (
        <section className="render-comparison-controls" aria-label="Compare rendered configurations">
          <label>Compare from<select value={compareFrom} onChange={(event) => setCompareFrom(event.target.value)}>{Object.keys(snapshots).map((name) => <option key={name} value={name}>{name}</option>)}</select></label>
          <label>Compare to<select value={compareTo} onChange={(event) => setCompareTo(event.target.value)}>{Object.keys(snapshots).map((name) => <option key={name} value={name}>{name}</option>)}</select></label>
          <button className="button secondary" type="button" onClick={() => setComparisonPair({ from: compareFrom, to: compareTo })}>Compare renders</button>
        </section>
      )}
      {comparison && <RenderDiffGraph comparison={comparison} theme={theme} />}
    </main>
  )
}
