import React from 'react';
import { AlertCircle, RotateCcw } from 'lucide-react';

interface State {
  error: Error | null;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  State
> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error) {
    // Keep error visible to user via UI fallback instead of silent blank crash
    console.error('CutDeck Studio runtime error:', error);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="fixed inset-0 bg-[#0b0b0e] text-zinc-100 flex items-center justify-center p-6">
          <div className="max-w-md w-full rounded-2xl border border-rose-500/40 bg-[#15151c] p-6 flex flex-col gap-4 text-center">
            <div className="w-12 h-12 mx-auto rounded-xl bg-rose-500/15 text-rose-300 flex items-center justify-center">
              <AlertCircle className="w-6 h-6" />
            </div>
            <div className="space-y-1.5">
              <h1 className="text-base font-bold">Something went wrong</h1>
              <p className="text-xs text-zinc-400 break-words leading-relaxed">
                {this.state.error.message || 'An unexpected error occurred while processing audio.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => this.setState({ error: null })}
              className="h-10 px-4 rounded-xl bg-zinc-100 hover:bg-white text-zinc-950 font-bold text-xs inline-flex items-center justify-center gap-2 cursor-pointer mx-auto"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Return to Studio</span>
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
