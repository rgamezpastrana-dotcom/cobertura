/**
 * Shared HTTP utilities enforcing explicit request timeouts, external AbortSignal
 * cancellation chaining, protocol validation, and controlled CORS/network errors.
 */

export const DEFAULT_HTTP_TIMEOUT_MS = 20_000;
export const RASTER_HTTP_TIMEOUT_MS = 45_000;

export function validateHttpUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Ingrese una URL válida que comience con https:// o http://.');
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Solo se admiten direcciones con protocolo https:// o http://.');
  }
  return parsed.toString();
}

export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  options: {
    timeoutMs?: number;
    contextLabel?: string;
  } = {}
): Promise<Response> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS;
  const contextLabel = options.contextLabel ?? 'el servicio remoto';
  const externalSignal = init.signal ?? undefined;

  if (externalSignal?.aborted) {
    const abortErr = new Error('Solicitud cancelada por el usuario.');
    abortErr.name = 'AbortError';
    throw abortErr;
  }

  const controller = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => {
    controller.abort();
  };

  if (externalSignal) {
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timerId = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } catch (err) {
    if (timedOut) {
      throw new Error(
        `Tiempo de espera agotado (${Math.round(timeoutMs / 1000)} s) al consultar ${contextLabel}. Verifique la disponibilidad del servicio o reduzca la extensión.`
      );
    }
    if (
      externalSignal?.aborted ||
      (err instanceof Error && err.name === 'AbortError')
    ) {
      const abortErr = new Error('Solicitud cancelada por el usuario.');
      abortErr.name = 'AbortError';
      throw abortErr;
    }
    throw new Error(
      `No fue posible conectar con ${contextLabel}. Puede tratarse de una restricción CORS del servidor externo o de una pérdida temporal de conexión.`
    );
  } finally {
    globalThis.clearTimeout(timerId);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}
