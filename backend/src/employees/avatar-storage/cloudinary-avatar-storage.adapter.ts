import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  destroyOnCloudinary,
  extractCloudinaryPublicIdFromUrl,
  uploadToCloudinary,
  type CloudinaryConfig,
} from '../../common/storage/cloudinary-client.js';
import type { AvatarFileInput, AvatarStorageAdapter, StoredAvatar } from './avatar-storage.adapter.js';
import { resolvePublicAvatarUrl } from './avatar-url.helper.js';

@Injectable()
export class CloudinaryAvatarStorageAdapter implements AvatarStorageAdapter {
  constructor(private readonly config: CloudinaryConfig) {}

  async store(input: AvatarFileInput): Promise<StoredAvatar> {
    const extension = input.contentType === 'image/png' ? 'png' : 'jpg';
    const fileId = randomUUID();
    const publicId = `${this.config.folderPrefix}/avatars/${fileId}`;
    const uploaded = await uploadToCloudinary({
      config: this.config,
      resourceType: 'image',
      buffer: input.buffer,
      fileName: `${fileId}.${extension}`,
      mimeType: input.contentType,
      publicId,
      deliveryType: 'upload',
    });

    return {
      key: uploaded.secureUrl,
      contentType: input.contentType,
      size: input.buffer.length,
    };
  }

  async remove(key: string): Promise<void> {
    const publicId = extractCloudinaryPublicIdFromUrl(key, this.config.cloudName);
    if (!publicId) return;
    await destroyOnCloudinary({
      config: this.config,
      resourceType: 'image',
      publicId,
      deliveryType: 'upload',
    });
  }

  getPublicUrl(key: string): string {
    return resolvePublicAvatarUrl(key);
  }
}
