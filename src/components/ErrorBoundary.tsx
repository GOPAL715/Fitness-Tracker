import { Component, type ReactNode } from "react";
import { recordDiagnostic } from "../lib/diagnostics";

type Props = { children: ReactNode };
type State = { error: Error | null };

/**
 * Last-resort render error boundary: a component crash shows a recoverable
 * fallback (reload) instead of the white screen a quarantined bundle would
 * otherwise produce — the blank-screen class of bugs that reached production
 * before. The error is recorded into the on-device diagnostics ring buffer
 * (Profile → Download diagnostics) so support can see what failed.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error) {
    recordDiagnostic("render-error", error.message);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="auth-page" role="main">
        <div className="auth-card" style={{ textAlign: "center" }}>
          <h1 className="auth-title">AI FitTrack hit a snag</h1>
          <p className="auth-sub">
            Something went wrong rendering this screen. Your logged data is safe on the server —
            reloading usually clears it.
          </p>
          <button type="button" className="btn" onClick={() => window.location.reload()}>
            Reload app
          </button>
        </div>
      </div>
    );
  }
}
