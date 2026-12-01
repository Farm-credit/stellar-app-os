'use client';

import { Component, type ErrorInfo, type ReactNode } from 'react';
import { AlertCircle, RotateCcw } from 'lucide-react';
import { Button } from '@/components/atoms/Button';
import { Text } from '@/components/atoms/Text';
import { cn } from '@/lib/utils';

export interface BoundaryVisualizerErrorBoundaryProps {
  children: ReactNode;
  fallbackTitle?: string;
  onReset?: () => void;
  className?: string;
}

interface BoundaryVisualizerErrorBoundaryState {
  hasError: boolean;
  errorMessage: string | null;
}

/**
 * Error boundary wrapping BoundaryVisualizer so unexpected rendering, SVG
 * projection, or file-handling runtime errors fail safely with recovery.
 */
export class BoundaryVisualizerErrorBoundary extends Component<
  BoundaryVisualizerErrorBoundaryProps,
  BoundaryVisualizerErrorBoundaryState
> {
  constructor(props: BoundaryVisualizerErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: null };
  }

  static getDerivedStateFromError(error: Error): BoundaryVisualizerErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error.message || 'Unexpected boundary visualization error',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('[BoundaryVisualizerErrorBoundary]', error, info.componentStack);
  }

  private handleReset = (): void => {
    this.setState({ hasError: false, errorMessage: null });
    this.props.onReset?.();
  };

  render(): ReactNode {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          aria-live="assertive"
          className={cn(
            'space-y-4 rounded-2xl border border-destructive/40 bg-destructive/10 p-6 text-destructive',
            this.props.className
          )}
        >
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            <div className="space-y-1">
              <Text variant="h4" as="h2" className="text-destructive">
                {this.props.fallbackTitle ?? 'Boundary visualizer unavailable'}
              </Text>
              <p className="text-sm">
                {this.state.errorMessage ??
                  'An unexpected error occurred while rendering the drone flight boundary.'}
              </p>
            </div>
          </div>
          <Button type="button" variant="outline" size="sm" onClick={this.handleReset}>
            <RotateCcw className="mr-2 h-4 w-4" aria-hidden="true" />
            Try Again
          </Button>
        </div>
      );
    }

    return this.props.children;
  }
}
