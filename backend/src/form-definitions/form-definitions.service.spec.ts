import { Types } from 'mongoose';
import { NotFoundException } from '@nestjs/common';
import { DefinitionActivityQueryDto } from '../audit-logs/dto/definition-activity-query.dto.js';
import { describe, expect, it, vi } from 'vitest';
import { FormDefinitionsService } from './form-definitions.service.js';

function listQuery<T>(value: T) {
  const chain = {
    sort: vi.fn(),
    skip: vi.fn(),
    limit: vi.fn(),
    lean: vi.fn(),
    exec: vi.fn().mockResolvedValue(value),
  };
  chain.sort.mockReturnValue(chain);
  chain.skip.mockReturnValue(chain);
  chain.limit.mockReturnValue(chain);
  chain.lean.mockReturnValue(chain);
  return chain;
}

function createService(
  forms: Record<string, unknown>,
  validator: Record<string, unknown>,
  options?: {
    requests?: Record<string, unknown>;
    workflows?: Record<string, unknown>;
    bpmnCompiler?: Record<string, unknown>;
    workflowValidator?: Record<string, unknown>;
    auditLogs?: Record<string, unknown>;
  },
) {
  return new FormDefinitionsService(
    forms as never,
    {
      find: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          lean: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue([]) }),
        }),
      }),
    } as never,
    (options?.workflows ?? {}) as never,
    (options?.requests ?? {}) as never,
    { find: vi.fn() } as never,
    { find: vi.fn() } as never,
    validator as never,
    {
      requireAssignable: vi.fn((groupId: string) => Promise.resolve(new Types.ObjectId(groupId))),
    } as never,
    (options?.auditLogs ?? { record: vi.fn().mockResolvedValue(undefined) }) as never,
    undefined,
    options?.bpmnCompiler as never,
    options?.workflowValidator as never,
  );
}

describe('FormDefinitionsService system fields and grouping', () => {
  it('given a missing form, when reading its change history, then return not found without reading audit logs', async () => {
    const auditLogs = { findDefinitionActivity: vi.fn() };
    const service = createService({ exists: vi.fn().mockResolvedValue(null) }, {}, { auditLogs });
    await expect(service.activity(new Types.ObjectId().toString(), new DefinitionActivityQueryDto())).rejects.toBeInstanceOf(NotFoundException);
    expect(auditLogs.findDefinitionActivity).not.toHaveBeenCalled();
  });

  it('given ordinary client fields, when a form is created, then required system fields are normalized before validation and persistence', async () => {
    const normalizedFields = [
      { key: 'request_code', autoFill: { source: 'REQUEST_CODE', readOnly: true } },
      { key: 'request_status', autoFill: { source: 'REQUEST_STATUS', readOnly: true } },
      { key: 'reason', type: 'TEXT' },
    ];
    const validator = {
      ensureSystemRequestFields: vi.fn().mockReturnValue(normalizedFields),
      assertDefinitionValid: vi.fn(),
      assertSystemRequestFieldsValid: vi.fn(),
    };
    const groupId = new Types.ObjectId();
    const item = {
      _id: new Types.ObjectId(),
      code: 'LEAVE',
      version: 1,
      name: 'Đơn xin nghỉ phép',
      groupId,
      status: 'DRAFT',
      fields: normalizedFields,
      settings: {},
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const forms = {
      exists: vi.fn().mockResolvedValue(false),
      create: vi.fn().mockResolvedValue(item),
    };
    const service = createService(forms, validator);

    await service.create(
      { user: { id: new Types.ObjectId().toString() } } as never,
      {
        code: 'leave',
        name: 'Đơn xin nghỉ phép',
        groupId: groupId.toString(),
        fields: [{ key: 'reason', type: 'TEXT' }],
      } as never,
    );

    expect(validator.assertDefinitionValid).toHaveBeenCalledWith(normalizedFields);
    expect(validator.assertSystemRequestFieldsValid).toHaveBeenCalledWith(normalizedFields);
    expect(forms.create).toHaveBeenCalledWith(
      expect.objectContaining({ groupId, fields: normalizedFields }),
    );
  });

  it('given missing and explicit-null group identifiers, when ungrouped forms are listed, then one MongoDB null filter covers both states', async () => {
    const forms = {
      find: vi.fn().mockReturnValue(listQuery([])),
      countDocuments: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(0) }),
    };
    const validator = { ensureSystemRequestFields: vi.fn() };
    const service = createService(forms, validator);

    await service.findAll({
      ungrouped: 'true',
      page: 1,
      limit: 20,
      sortBy: 'updatedAt',
      sortOrder: 'desc',
    } as never);

    expect(forms.find).toHaveBeenCalledWith({ groupId: null });
    expect(forms.countDocuments).toHaveBeenCalledWith({ groupId: null });
  });

  it('given excludeArchived=true without explicit status, when forms are listed, then excludes ARCHIVED forms and respects explicit status filter', async () => {
    const forms = {
      find: vi.fn().mockReturnValue(listQuery([])),
      countDocuments: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(0) }),
    };
    const validator = { ensureSystemRequestFields: vi.fn() };
    const service = createService(forms, validator);

    await service.findAll({
      excludeArchived: 'true',
      page: 1,
      limit: 10,
      sortBy: 'updatedAt',
      sortOrder: 'desc',
    } as never);
    expect(forms.find).toHaveBeenCalledWith({ status: { $ne: 'ARCHIVED' } });

    await service.findAll({
      status: 'ARCHIVED',
      excludeArchived: 'true',
      page: 1,
      limit: 10,
      sortBy: 'updatedAt',
      sortOrder: 'desc',
    } as never);
    expect(forms.find).toHaveBeenCalledWith({ status: 'ARCHIVED' });
  });

  it('given an editable draft, when its code is changed, then the normalized code is checked and persisted', async () => {
    const id = new Types.ObjectId();
    const fields = [{ key: 'request_code', type: 'TEXT' }];
    const current = {
      _id: id,
      code: 'OLD_CODE',
      version: 1,
      name: 'Biểu mẫu cũ',
      status: 'DRAFT',
      fields,
      settings: {},
      createdAt: new Date(),
      updatedAt: new Date(),
      get: vi.fn().mockReturnValue(0),
      toObject: vi.fn().mockReturnValue({ fields, settings: {} }),
    };
    const updated = { ...current, code: 'NEW_CODE' };
    const findOneAndUpdate = vi.fn().mockReturnValue({
      exec: vi.fn().mockResolvedValue(updated),
    });
    const forms = {
      findById: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(current) }),
      exists: vi.fn().mockResolvedValue(false),
      findOneAndUpdate,
    };
    const validator = {
      ensureSystemRequestFields: vi.fn().mockImplementation((value) => value),
      assertDefinitionValid: vi.fn(),
      assertSystemRequestFieldsValid: vi.fn(),
    };
    const service = createService(forms, validator);

    const result = await service.update(
      { user: { id: new Types.ObjectId().toString() } } as never,
      id.toString(),
      { code: ' new_code ' } as never,
    );

    expect(forms.exists).toHaveBeenCalledWith({ code: 'NEW_CODE', _id: { $ne: id } });
    expect(findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ _id: id, status: 'DRAFT' }),
      expect.objectContaining({ $set: expect.objectContaining({ code: 'NEW_CODE' }) }),
      expect.objectContaining({ runValidators: true }),
    );
    expect(result.code).toBe('NEW_CODE');
  });

  it('given another form already uses the requested code, when a draft is updated, then the duplicate code is rejected', async () => {
    const id = new Types.ObjectId();
    const current = {
      _id: id,
      code: 'OLD_CODE',
      status: 'DRAFT',
    };
    const findOneAndUpdate = vi.fn();
    const forms = {
      findById: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(current) }),
      exists: vi.fn().mockResolvedValue(true),
      findOneAndUpdate,
    };
    const service = createService(forms, {});

    await expect(service.update(
      { user: { id: new Types.ObjectId().toString() } } as never,
      id.toString(),
      { code: 'EXISTING_CODE' } as never,
    )).rejects.toThrow('Mã biểu mẫu đã tồn tại.');
    expect(findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('given an editable draft, when update tries to clear groupId, then BadRequestException is thrown before updating', async () => {
    const id = new Types.ObjectId();
    const fields = [{ key: 'request_code', type: 'TEXT' }];
    const current = {
      _id: id,
      code: 'OLD_CODE',
      status: 'DRAFT',
      fields,
      settings: {},
      toObject: vi.fn().mockReturnValue({ fields, settings: {} }),
    };
    const findOneAndUpdate = vi.fn();
    const forms = {
      findById: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(current) }),
      findOneAndUpdate,
    };
    const validator = {
      ensureSystemRequestFields: vi.fn().mockImplementation((value) => value),
      assertDefinitionValid: vi.fn(),
      assertSystemRequestFieldsValid: vi.fn(),
    };
    const service = createService(forms, validator);

    await expect(service.update(
      { user: { id: new Types.ObjectId().toString() } } as never,
      id.toString(),
      { groupId: null } as never,
    )).rejects.toThrow('Biểu mẫu bắt buộc phải thuộc một nhóm biểu mẫu.');
    expect(findOneAndUpdate).not.toHaveBeenCalled();
  });

  it('given a published form with zero requests, when reverted to draft, then the form and paired workflow return to DRAFT status', async () => {
    const id = new Types.ObjectId();
    const fields = [{ key: 'request_code', type: 'TEXT' }];
    const form = {
      _id: id,
      code: 'LEAVE',
      version: 1,
      name: 'Đơn nghỉ phép',
      status: 'PUBLISHED',
      fields,
      settings: {},
      publishedAt: new Date(),
      publishedBy: new Types.ObjectId(),
      createdAt: new Date(),
      updatedAt: new Date(),
      save: vi.fn().mockResolvedValue(undefined),
    };
    const workflow = {
      _id: new Types.ObjectId(),
      code: 'LEAVE_WORKFLOW',
      formDefinitionId: id,
      status: 'PUBLISHED',
      publishedAt: new Date(),
      publishedBy: new Types.ObjectId(),
      save: vi.fn().mockResolvedValue(undefined),
    };
    const forms = {
      findById: vi.fn().mockReturnValue({ session: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(form) }) }),
      exists: vi.fn().mockReturnValue({ session: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(null) }) }),
    };
    const requests = {
      exists: vi.fn().mockReturnValue({ session: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(null) }) }),
    };
    const workflows = {
      findOne: vi.fn().mockReturnValue({ session: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(workflow) }) }),
      exists: vi.fn().mockReturnValue({ session: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(null) }) }),
    };
    const validator = { ensureSystemRequestFields: vi.fn().mockImplementation((value) => value) };
    const service = createService(forms, validator, { requests, workflows });

    const result = await service.revertToDraft(
      { user: { id: new Types.ObjectId().toString() } } as never,
      id.toString(),
    );

    expect(form.status).toBe('DRAFT');
    expect(workflow.status).toBe('DRAFT');
    expect(form.save).toHaveBeenCalledTimes(1);
    expect(workflow.save).toHaveBeenCalledTimes(1);
    expect(result.status).toBe('DRAFT');
  });

  it('given a published form that already has a draft request, when revertToDraft is attempted, then ConflictException is thrown', async () => {
    const id = new Types.ObjectId();
    const form = {
      _id: id,
      code: 'LEAVE',
      version: 1,
      name: 'Đơn nghỉ phép',
      status: 'PUBLISHED',
      save: vi.fn(),
    };
    const forms = {
      findById: vi.fn().mockReturnValue({ session: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(form) }) }),
    };
    const requests = {
      exists: vi.fn().mockReturnValue({
        session: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue({ _id: new Types.ObjectId() }) }),
      }),
    };
    const service = createService(forms, {}, { requests });

    await expect(service.revertToDraft(
      { user: { id: new Types.ObjectId().toString() } } as never,
      id.toString(),
    )).rejects.toThrow('Biểu mẫu đã phát sinh phiếu (bao gồm bản nháp), không thể thu hồi về nháp. Hãy tạo phiên bản chỉnh sửa mới.');
    expect(form.save).not.toHaveBeenCalled();
  });
});
