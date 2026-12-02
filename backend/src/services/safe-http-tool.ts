import dns from 'dns/promises';
import net from 'net';
import { env } from '../config/env';
import { AppError } from '../utils/response';

export function isPrivateOrInternalIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    const [a, b] = parts;
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::') return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true; // Unique local
    if (lower.startsWith('fe80')) return true; // Link-local
    if (lower.startsWith('::ffff:')) {
      return isPrivateOrInternalIp(lower.replace('::ffff:', ''));
    }
    return false;
  }
  return true;
}

export async function validateSafeOutboundUrl(
  rawUrl: string,
  toolAllowedDomains: string[] = []
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new AppError(400, 'INVALID_TOOL_URL', 'Tool endpoint URL is malformed');
  }

  if (env.toolRequireHttps && parsed.protocol !== 'https:') {
    throw new AppError(403, 'HTTPS_REQUIRED', 'External tools must use HTTPS protocol');
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new AppError(403, 'UNSUPPORTED_PROTOCOL', 'Only HTTP(S) protocols are allowed');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new AppError(403, 'SSRF_BLOCKED', 'Access to internal/localhost hostnames is prohibited');
  }

  if (net.isIP(hostname) && isPrivateOrInternalIp(hostname)) {
    throw new AppError(403, 'SSRF_BLOCKED', 'Access to private or link-local IP addresses is prohibited');
  }

  const effectiveAllowlist =
    toolAllowedDomains.length > 0
      ? toolAllowedDomains.map((d) => d.toLowerCase())
      : env.toolAllowedDomains;

  const domainAllowed = effectiveAllowlist.some(
    (allowed) => hostname === allowed || hostname.endsWith(`.${allowed}`)
  );
  if (!domainAllowed) {
    throw new AppError(
      403,
      'DOMAIN_NOT_ALLOWLISTED',
      `Domain '${hostname}' is not in the tool domain allowlist`
    );
  }

  // DNS resolution SSRF defense (skip lookup failures only if explicitly mocked in unit tests)
  if (!net.isIP(hostname)) {
    try {
      const addresses = await dns.lookup(hostname, { all: true });
      for (const addr of addresses) {
        if (isPrivateOrInternalIp(addr.address)) {
          throw new AppError(
            403,
            'SSRF_DNS_BLOCKED',
            `Resolved IP '${addr.address}' for '${hostname}' is inside a private network`
          );
        }
      }
    } catch (err) {
      if (err instanceof AppError) throw err;
      throw new AppError(502, 'TOOL_DNS_RESOLUTION_FAILED', `Could not resolve tool domain '${hostname}'`);
    }
  }

  return parsed;
}

export async function executeSafeHttpTool(params: {
  endpointUrl: string;
  httpMethod: string;
  allowedDomains: string[];
  timeoutMs: number;
  maxRetries: number;
  payload: Record<string, unknown>;
  secretHeaders?: Record<string, string>;
}): Promise<{ status: number; body: unknown; durationMs: number }> {
  const safeUrl = await validateSafeOutboundUrl(params.endpointUrl, params.allowedDomains);
  const start = Date.now();
  let lastError: unknown;

  for (let attempt = 0; attempt <= params.maxRetries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), params.timeoutMs);
    try {
      const method = params.httpMethod.toUpperCase();
      const response = await fetch(safeUrl.toString(), {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(params.secretHeaders || {}),
        },
        body: ['GET', 'HEAD'].includes(method) ? undefined : JSON.stringify(params.payload),
        signal: controller.signal,
      });
      clearTimeout(timer);
      const text = await response.text();
      let parsedBody: unknown = text;
      try {
        parsedBody = JSON.parse(text);
      } catch {
        // leave as text
      }
      return {
        status: response.status,
        body: parsedBody,
        durationMs: Date.now() - start,
      };
    } catch (err) {
      clearTimeout(timer);
      lastError = err;
    }
  }

  throw new AppError(502, 'TOOL_EXECUTION_FAILED', 'External HTTP tool call failed after retries', {
    cause: lastError instanceof Error ? lastError.message : String(lastError),
  });
}
