import type { RequestWithContext } from './request-context.interface.js';

function firstHeaderValue(value: string | string[] | undefined): string | undefined {
  const source = Array.isArray(value) ? value[0] : value;
  const candidate = source?.split(',')[0]?.trim();
  return candidate || undefined;
}

/** Extracts the originating client IP, prioritizing reverse-proxy forwarding headers over internal hop IPs. */
export function extractClientIp(request: Partial<RequestWithContext>): string | undefined {
  return (
    firstHeaderValue(request.headers?.['x-forwarded-for']) ??
    firstHeaderValue(request.headers?.['x-real-ip']) ??
    request.ip ??
    request.socket?.remoteAddress ??
    undefined
  );
}
