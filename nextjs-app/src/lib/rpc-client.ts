export interface RpcEnvelope<T = unknown> {
  success?: boolean;
  message?: string;
  error?: string;
  data?: T;
  [key: string]: unknown;
}

/**
 * Typed Next.js client helper for calling /api/rpc from future React Server/Client modules
 * using the exact same protocol as window.rpc and google.script.run.
 */
export async function callSilayakaRpc<T = RpcEnvelope>(
  method: string,
  params: unknown[] = [],
  timeoutMs = 120_000
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch("/api/rpc", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ method, params }),
      signal: controller.signal,
      cache: "no-store",
    });

    const payload = (await response.json()) as RpcEnvelope & T;
    if (!response.ok || payload?.success === false) {
      throw new Error(payload?.message || payload?.error || `RPC ${method} failed`);
    }
    return payload;
  } finally {
    clearTimeout(timer);
  }
}
