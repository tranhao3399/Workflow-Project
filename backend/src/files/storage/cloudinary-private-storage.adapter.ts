import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import {
  destroyOnCloudinary,
  downloadFromCloudinary,
  uploadToCloudinary,
  type CloudinaryConfig,
} from '../../common/storage/cloudinary-client.js';
import type { StorageAdapter, StoredPrivateFile, StoreFileInput } from './storage-adapter.js';

@Injectable()
export class CloudinaryPrivateStorageAdapter implements StorageAdapter {
  readonly provider = 'CLOUDINARY' as const;

  constructor(private readonly config: CloudinaryConfig) {}

  async store(input: StoreFileInput): Promise<StoredPrivateFile> {
    const extension = input.extension.toLowerCase();
    if (!/^[a-z0-9]{1,16}$/.test(extension)) throw new Error('Invalid private file extension.');

    const publicId = `${this.config.folderPrefix}/request-files/${randomUUID()}.${extension}`;
    const uploaded = await uploadToCloudinary({
      config: this.config,
      resourceType: 'raw',
      buffer: input.buffer,
      fileName: `${randomUUID()}.${extension}`,
      mimeType: 'application/octet-stream',
      publicId,
      deliveryType: 'authenticated',
    });

    return {
      storageProvider: this.provider,
      bucket: this.config.cloudName,
      storageKey: uploaded.publicId,
      sizeBytes: input.buffer.length,
    };
  }

  async open(storageKey: string): Promise<Readable> {
    return downloadFromCloudinary({
      config: this.config,
      resourceType: 'raw',
      publicId: storageKey,
      deliveryType: 'authenticated',
    });
  }

  async remove(storageKey: string): Promise<void> {
    await destroyOnCloudinary({
      config: this.config,
      resourceType: 'raw',
      publicId: storageKey,
      deliveryType: 'authenticated',
    });
  }
}
