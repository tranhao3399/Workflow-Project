import { ConflictException, Injectable } from '@nestjs/common';
import type { Types } from 'mongoose';
import type { FormDefinition } from '../form-definitions/schemas/form-definition.schema.js';
import { DynamicFormValidatorService } from '../form-definitions/dynamic-form-validator.service.js';
import type { WorkflowDefinition } from '../workflow-definitions/schemas/workflow-definition.schema.js';
import { isRecord } from './request-data.helpers.js';
import { withoutRetiredFormSettings } from '../form-definitions/retired-form-settings.js';
import { withoutRetiredStepMetadata } from '../workflow-definitions/retired-workflow-metadata.js';

@Injectable()
export class RequestSnapshotFactory {
  constructor(private readonly dynamicFormValidator: DynamicFormValidatorService) {}

  createFormSnapshot(form: FormDefinition & { _id: Types.ObjectId }): Record<string, unknown> {
    const plain = toPlainDocument(form);
    return {
      id: form._id.toString(),
      code: plain.code,
      version: plain.version,
      name: plain.name,
      ...(plain.description ? { description: plain.description } : {}),
      fields: this.normalizedFormFields(plain.fields),
      settings: withoutRetiredFormSettings(plain.settings ?? {}),
    };
  }

  normalizedFormFields(fields: FormDefinition['fields']): FormDefinition['fields'] {
    return this.dynamicFormValidator.ensureSystemRequestFields(fields);
  }

  normalizeFormSnapshot(value: unknown): unknown {
    if (!isRecord(value) || !Array.isArray(value.fields)) return value;
    return {
      ...value,
      fields: this.dynamicFormValidator.ensureSystemRequestFields(value.fields),
    };
  }

  createWorkflowSnapshot(workflow: WorkflowDefinition & { _id: Types.ObjectId }): Record<string, unknown> {
    const plain = toPlainDocument(workflow);
    return {
      id: workflow._id.toString(),
      code: plain.code,
      version: plain.version,
      name: plain.name,
      startStepKey: plain.startStepKey,
      steps: withoutRetiredStepMetadata(plain.steps),
    };
  }

  requireSnapshot(value: unknown, label: string): Record<string, unknown> {
    if (!isRecord(value)) {
      throw new ConflictException({ code: 'INVALID_REQUEST_SNAPSHOT', message: `${label} không hợp lệ.` });
    }
    return value;
  }
}

function toPlainDocument<T extends object>(value: T): T {
  const candidate = value as { toObject?: (options?: { depopulate?: boolean }) => T };
  return typeof candidate.toObject === 'function' ? candidate.toObject({ depopulate: true }) : value;
}
