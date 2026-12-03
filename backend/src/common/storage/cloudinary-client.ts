import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeWebReadableStream } from 'node:stream/web';
import type { ConfigService } from '@nestjs/config';

export interface CloudinaryConfig {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  folderPrefix: string;
}

export interface CloudinaryUploadResult {
  publicId: string;
  secureUrl: string;
  bytes: number;
}

export function readCloudinaryConfig(configService?: Pick<ConfigService, 'get'>): CloudinaryConfig | undefined {
  const read = (key: string) => (
    configService?.get<string>(key) ?? process.env[key] ?? ''
  ).trim();

  const driver = read('STORAGE_DRIVER').toLowerCase();
  if (driver === 'local') return undefined;

  const cloudName = read('CLOUDINARY_CLOUD_NAME');
  const apiKey = read('CLOUDINARY_API_KEY');
  const apiSecret = read('CLOUDINARY_API_SECRET');
  if (!cloudName || !apiKey || !apiSecret) return undefined;

  const rawFolder = read('CLOUDINARY_FOLDER') || 'nexasport';
  const folderPrefix = rawFolder.replace(/^\/+|\/+$/g, '') || 'nexasport';
  return { cloudName, apiKey, apiSecret, folderPrefix };
}

export function signCloudinaryParams(
  params: Record<string, string | number | undefined>,
  apiSecret: string,
): string {
  const serialized = Object.entries(params)
    .filter(([, value]) => value !== undefined && value !== '')
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`)
    .join('&');
  return createHash('sha1').update(`${serialized}${apiSecret}`).digest('hex');
}

export async function uploadToCloudinary(options: {
  config: CloudinaryConfig;
  resourceType: 'image' | 'raw';
  buffer: Buffer;
  fileName: string;
  mimeType: string;
  publicId: string;
  deliveryType?: 'upload' | 'authenticated';
}): Promise<CloudinaryUploadResult> {
  const { config, resourceType, buffer, fileName, mimeType, publicId, deliveryType = 'upload' } = options;
  const timestamp = Math.floor(Date.now() / 1000);
  const signedParams: Record<string, string | number | undefined> = {
    public_id: publicId,
    timestamp,
    ...(deliveryType !== 'upload' ? { type: deliveryType } : {}),
  };
  const signature = signCloudinaryParams(signedParams, config.apiSecret);

  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(buffer)], { type: mimeType }), fileName);
  form.append('api_key', config.apiKey);
  form.append('timestamp', String(timestamp));
  form.append('public_id', publicId);
  if (deliveryType !== 'upload') {
    form.append('type', deliveryType);
  }
  form.append('signature', signature);

  const response = await fetch(
    `https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/${resourceType}/upload`,
    { method: 'POST', body: form },
  );
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`Cloudinary upload failed (${response.status}): ${detail || response.statusText}`);
  }
  const payload = (await response.json()) as {
    public_id?: string;
    secure_url?: string;
    bytes?: number;
  };
  if (!payload.public_id || !payload.secure_url) {
    throw new Error('Cloudinary upload response missing public_id or secure_url.');
  }
  return {
    publicId: payload.public_id,
    secureUrl: payload.secure_url,
    bytes: typeof payload.bytes === 'number' ? payload.bytes : buffer.length,
  };
}

export async function downloadFromCloudinary(options: {
  config: CloudinaryConfig;
  resourceType: 'raw' | 'image';
  publicId: string;
  deliveryType?: 'upload' | 'authenticated';
}): Promise<Readable> {
  const { config, resourceType, publicId, deliveryType = 'authenticated' } = options;
  const timestamp = Math.floor(Date.now() / 1000);
  const signedParams: Record<string, string | number | undefined> = {
    public_id: publicId,
    timestamp,
    type: deliveryType,
  };
  const signature = signCloudinaryParams(signedParams, config.apiSecret);

  const query = new URLSearchParams({
    api_key: config.apiKey,
    public_id: publicId,
    timestamp: String(timestamp),
    type: deliveryType,
    signature,
  });

  const response = await fetch(
    `https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/${resourceType}/download?${query.toString()}`,
    { method: 'GET' },
  );
  if (!response.ok || !response.body) {
    const detail = await response.text().catch(() => '');
    throw new Error(`Cloudinary download failed (${response.status}): ${detail || response.statusText}`);
  }
  return Readable.fromWeb(response.body as unknown as NodeWebReadableStream);
}

export async function destroyOnCloudinary(options: {
  config: CloudinaryConfig;
  resourceType: 'image' | 'raw';
  publicId: string;
  deliveryType?: 'upload' | 'authenticated';
}): Promise<void> {
  const { config, resourceType, publicId, deliveryType = 'upload' } = options;
  const timestamp = Math.floor(Date.now() / 1000);
  const signedParams: Record<string, string | number | undefined> = {
    public_id: publicId,
    timestamp,
    ...(deliveryType !== 'upload' ? { type: deliveryType } : {}),
  };
  const signature = signCloudinaryParams(signedParams, config.apiSecret);

  const body = new URLSearchParams({
    api_key: config.apiKey,
    public_id: publicId,
    timestamp: String(timestamp),
    signature,
    ...(deliveryType !== 'upload' ? { type: deliveryType } : {}),
  });

  const response = await fetch(
    `https://api.cloudinary.com/v1_1/${encodeURIComponent(config.cloudName)}/${resourceType}/destroy`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    },
  );
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`Cloudinary destroy failed (${response.status}): ${detail || response.statusText}`);
  }
}

export function extractCloudinaryPublicIdFromUrl(
  url: string,
  cloudName: string,
): string | undefined {
  const escapedCloud = cloudName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(
    `^https?://res\\.cloudinary\\.com/${escapedCloud}/[^/]+/upload/(?:v\\d+/)?(.+?)(?:\\.[a-z0-9]+)?$`,
    'i',
  );
  const match = pattern.exec(url.trim());
  return match?.[1] ? decodeURIComponent(match[1]) : undefined;
}
