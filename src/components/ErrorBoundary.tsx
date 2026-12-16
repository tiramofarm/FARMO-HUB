import React from 'react';
import { BrandLogo } from './branding/BrandLogo';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error.message || 'Terjadi kesalahan aplikasi.' };
  }

  componentDidCatch(error: Error) {
    console.error('ErrorBoundary caught:', error);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#F6F8F6] dark:bg-[#081510] p-6">
          <div className="max-w-lg w-full bg-white dark:bg-[#0E1E17] border border-neutral-200 dark:border-emerald-950 rounded-2xl p-6 space-y-5">
            <BrandLogo variant="lockup" size="sm" />
            <div className="space-y-2 border-t border-[#EBF0EC] dark:border-[#183025] pt-4">
              <h2 className="text-lg font-semibold text-[#0C3B2E] dark:text-emerald-200">
                Terjadi Gangguan Sistem
              </h2>
              <p className="text-sm text-neutral-600 dark:text-neutral-300 break-words font-mono">
                {this.state.message}
              </p>
            </div>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 text-sm font-medium rounded-lg bg-[#0C3B2E] text-white hover:bg-[#145240] transition-colors"
            >
              Muat Ulang Halaman
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
