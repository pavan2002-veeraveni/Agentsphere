const SECRET_KEYS = /api[-_]?key|secret|token|password|authorization|credential|cookie/i;

export function redactSensitiveData(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return value
      .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]')
      .replace(/sk-[A-Za-z0-9]{12,}/g, 'sk-[REDACTED]');
  }
  if (Array.isArray(value)) {
    return value.map(redactSensitiveData);
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SECRET_KEYS.test(k) ? '[REDACTED]' : redactSensitiveData(v);
    }
    return out;
  }
  return value;
}
