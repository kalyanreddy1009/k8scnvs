// SPDX-License-Identifier: AGPL-3.0-only
import { Component } from 'react'
import type { ReactNode } from 'react'
import { AlertTriangle } from 'lucide-react'

interface ErrorBoundaryProps {
  children: ReactNode
}

interface ErrorBoundaryState {
  failed: boolean
}

export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { failed: false }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { failed: true }
  }

  render() {
    if (this.state.failed) {
      return (
        <div className="workspace-error" role="alert">
          <AlertTriangle size={24} aria-hidden="true" />
          <h1>The workspace could not be rendered</h1>
          <p>Reload to restore the initial local project. No source was uploaded.</p>
          <button
            className="button primary"
            type="button"
            onClick={() => window.location.reload()}
          >
            Reload k8scnvs
          </button>
        </div>
      )
    }
    return this.props.children
  }
}
