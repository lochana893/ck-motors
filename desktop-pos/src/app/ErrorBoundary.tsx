import { Component, type ReactNode } from "react";
import { AlertTriangle } from "lucide-react";

export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  componentDidCatch(error: Error) {
    window.ck?.app.log("error", `UI crash: ${error.stack || error.message}`);
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="flex h-full items-center justify-center p-10">
        <div className="max-w-md rounded-xl border border-line bg-card p-8 text-center shadow-sm">
          <AlertTriangle className="mx-auto size-10 text-brand" />
          <h2 className="mt-4 text-lg font-semibold">This screen hit an unexpected problem</h2>
          <p className="mt-2 text-sm text-muted">No data was changed. The error has been written to the application log.</p>
          <pre className="mt-4 max-h-32 overflow-auto rounded bg-card-2 p-2 text-left text-xs text-muted">{this.state.error.message}</pre>
          <button className="mt-5 rounded-md bg-brand px-4 py-2 text-sm font-medium text-white" onClick={() => this.setState({ error: null })}>Try again</button>
        </div>
      </div>
    );
  }
}
