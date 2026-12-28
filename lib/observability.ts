import {
  context,
  propagation,
  SpanStatusCode,
  trace,
  type Context,
  type Span,
} from '@opentelemetry/api';
import { randomUUID } from 'node:crypto';
import { requestContext } from '@/lib/logger';

const TRACER_NAME = process.env.OTEL_SERVICE_NAME ?? process.env.SERVICE_NAME ?? 'harvesta-app';
const tracer = trace.getTracer(TRACER_NAME);

export interface TraceCarrier {
  [key: string]: string | undefined;
}

export interface ObservabilityRequest {
  method: string;
  route: string;
  headers?: Headers | TraceCarrier;
}

export interface ObservabilityResponse {
  status: number;
  headers?: Headers;
}

export interface ObservabilityLogger {
  info(message: string, fields?: Record<string, unknown>): void;
  error(message: string, fields?: Record<string, unknown>): void;
}

export interface ObservabilityOptions {
  logger?: ObservabilityLogger;
  requestIdFactory?: () => string;
}

function carrierFromHeaders(headers: Headers | TraceCarrier | undefined): TraceCarrier {
  if (!headers) return {};
  if (headers instanceof Headers) {
    return {
      traceparent: headers.get('traceparent') ?? undefined,
      tracestate: headers.get('tracestate') ?? undefined,
    };
  }
  return {
    traceparent: headers.traceparent ?? headers.Traceparent,
    tracestate: headers.tracestate ?? headers.Tracestate,
  };
}

function setResponseTraceHeaders(headers: Headers, span: Span): void {
  const carrier: TraceCarrier = {};
  propagation.inject(trace.setSpan(context.active(), span), carrier);
  if (carrier.traceparent) headers.set('traceparent', carrier.traceparent);
  if (carrier.tracestate) headers.set('tracestate', carrier.tracestate);
}

/**
 * Runs a backend operation inside an OpenTelemetry server span and a request
 * context. Incoming W3C trace headers are continued when valid; otherwise a
 * new trace is started by the configured OpenTelemetry SDK.
 */
export async function withObservability<T>(
  request: ObservabilityRequest,
  operation: () => Promise<T>,
  options: ObservabilityOptions = {}
): Promise<T> {
  const parent = propagation.extract(context.active(), carrierFromHeaders(request.headers));
  const requestId = options.requestIdFactory?.() ?? randomUUID();

  return context.with(parent, () =>
    tracer.startActiveSpan(`${request.method} ${request.route}`, async (span) => {
      span.setAttributes({
        'http.method': request.method,
        'http.route': request.route,
        'service.name': TRACER_NAME,
        'app.request_id': requestId,
      });
      return requestContext.run({ txId: requestId }, async () => {
        const startedAt = Date.now();
        options.logger?.info('request.started', {
          requestId,
          method: request.method,
          route: request.route,
          traceId: span.spanContext().traceId,
          spanId: span.spanContext().spanId,
        });
        try {
          const result = await operation();
          span.setStatus({ code: SpanStatusCode.OK });
          options.logger?.info('request.completed', {
            requestId,
            method: request.method,
            route: request.route,
            durationMs: Date.now() - startedAt,
          });
          return result;
        } catch (error) {
          span.recordException(error as Error);
          span.setStatus({ code: SpanStatusCode.ERROR });
          options.logger?.error('request.failed', {
            requestId,
            method: request.method,
            route: request.route,
            durationMs: Date.now() - startedAt,
            error: error instanceof Error ? error.message : String(error),
          });
          throw error;
        } finally {
          span.end();
        }
      });
    })
  );
}

/** Adds the current span's W3C headers to a response without exposing secrets. */
export function addTraceHeaders(response: Response, span = trace.getActiveSpan()): Response {
  if (span) setResponseTraceHeaders(response.headers, span);
  return response;
}

/** Returns identifiers suitable for structured logs and correlation dashboards. */
export function getTraceContext(): { traceId: string; spanId: string } {
  const span = trace.getActiveSpan();
  if (!span) return { traceId: 'no-trace', spanId: 'no-span' };
  const spanContext = span.spanContext();
  return { traceId: spanContext.traceId, spanId: spanContext.spanId };
}
