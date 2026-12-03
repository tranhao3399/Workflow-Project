import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  extractCloudinaryPublicIdFromUrl,
  readCloudinaryConfig,
  signCloudinaryParams,
} from './cloudinary-client.js';
import { resolvePublicAvatarUrl } from '../../employees/avatar-storage/avatar-url.helper.js';

function mockConfig(values: Record<string, string | undefined>) {
  return {
    get: <T = string>(key: string) => values[key] as T | undefined,
  };
}

describe('Cloudinary storage helpers', () => {
  it('given missing Cloudinary credentials, when reading config, then undefined is returned for local storage fallback', () => {
    expect(readCloudinaryConfig(mockConfig({ CLOUDINARY_CLOUD_NAME: 'demo' }))).toBeUndefined();
  });

  it('given STORAGE_DRIVER=local with Cloudinary credentials set, when reading config, then local storage wins and undefined is returned', () => {
    const config = readCloudinaryConfig(mockConfig({
      STORAGE_DRIVER: 'local',
      CLOUDINARY_CLOUD_NAME: 'demo-cloud',
      CLOUDINARY_API_KEY: 'key-123',
      CLOUDINARY_API_SECRET: 'secret-456',
    }));

    expect(config).toBeUndefined();
  });

  it('given complete Cloudinary credentials, when reading config, then trimmed config and normalized folder prefix are returned', () => {
    const config = readCloudinaryConfig(mockConfig({
      CLOUDINARY_CLOUD_NAME: ' demo-cloud ',
      CLOUDINARY_API_KEY: ' key-123 ',
      CLOUDINARY_API_SECRET: ' secret-456 ',
      CLOUDINARY_FOLDER: '/prod/nexasport/',
    }));

    expect(config).toEqual({
      cloudName: 'demo-cloud',
      apiKey: 'key-123',
      apiSecret: 'secret-456',
      folderPrefix: 'prod/nexasport',
    });
  });

  it('given unsorted params including empty values, when signing Cloudinary params, then SHA-1 matches sorted non-empty query string plus secret', () => {
    const signature = signCloudinaryParams(
      {
        timestamp: 1700000000,
        public_id: 'nexasport/files/abc',
        type: 'authenticated',
        empty: '',
        skipped: undefined,
      },
      'my-secret',
    );

    const expected = createHash('sha1')
      .update('public_id=nexasport/files/abc&timestamp=1700000000&type=authenticatedmy-secret')
      .digest('hex');

    expect(signature).toBe(expected);
  });

  it('given a Cloudinary image secure URL, when extracting publicId, then folder and decoded publicId without extension are returned', () => {
    const publicId = extractCloudinaryPublicIdFromUrl(
      'https://res.cloudinary.com/demo-cloud/image/upload/v1712345678/nexasport/avatars/EMP0001%20photo.png',
      'demo-cloud',
    );

    expect(publicId).toBe('nexasport/avatars/EMP0001 photo');
    expect(
      extractCloudinaryPublicIdFromUrl('https://res.cloudinary.com/other-cloud/image/upload/v1/abc.png', 'demo-cloud'),
    ).toBeUndefined();
  });
});

describe('resolvePublicAvatarUrl', () => {
  it('given an external HTTPS avatar URL vs a local filename, when resolving public avatar URL, then HTTPS stays unchanged and local key maps to /uploads/avatars', () => {
    expect(resolvePublicAvatarUrl('https://res.cloudinary.com/demo/image/upload/v1/nexasport/avatars/a.png')).toBe(
      'https://res.cloudinary.com/demo/image/upload/v1/nexasport/avatars/a.png',
    );
    expect(resolvePublicAvatarUrl('emp01_avatar.webp')).toBe('/uploads/avatars/emp01_avatar.webp');
  });
});
