import { ConflictException } from '@nestjs/common';
import { Types } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { FormGroupsService } from './form-groups.service.js';

function query<T>(value: T) {
  const chain = {
    select: vi.fn(),
    lean: vi.fn(),
    exec: vi.fn().mockResolvedValue(value),
  };
  chain.select.mockReturnValue(chain);
  chain.lean.mockReturnValue(chain);
  return chain;
}

function createService() {
  const groups = {
    findById: vi.fn(),
    findOne: vi.fn(),
    deleteOne: vi.fn(),
  };
  const forms = {
    exists: vi.fn(),
    distinct: vi.fn(),
  };
  const service = new FormGroupsService(groups as never, forms as never, { record: vi.fn() } as never);
  return { service, groups, forms };
}

describe('FormGroupsService', () => {
  it('given a group containing forms, when delete is requested, then deletion is rejected and existing forms remain assigned', async () => {
    const { service, groups, forms } = createService();
    const id = new Types.ObjectId();
    groups.findById.mockReturnValue(query({ _id: id, code: 'HR', name: 'Nhân sự' }));
    forms.exists.mockResolvedValue({ _id: new Types.ObjectId() });

    await expect(service.remove({ user: { id: new Types.ObjectId().toString() } } as never, id.toString()))
      .rejects.toThrow('Không thể xóa nhóm đang có biểu mẫu.');
    expect(groups.deleteOne).not.toHaveBeenCalled();
  });

  it('given a group containing forms, when update with new code and name is requested, then update succeeds and preserves assigned formCount', async () => {
    const { service, groups, forms } = createService();
    const id = new Types.ObjectId();
    const save = vi.fn().mockResolvedValue(undefined);
    groups.findById.mockReturnValue(query({ _id: id, code: 'HR', name: 'Nhân sự', isActive: true, sortOrder: 0, save }));
    forms.distinct.mockResolvedValue(['DON_XIN_NGHI_PHEP']);

    const result = await service.update(
      { user: { id: new Types.ObjectId().toString() } } as never,
      id.toString(),
      { code: 'HR_PEOPLE', name: 'Nhân sự mới' },
    );

    expect(save).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ id: id.toString(), code: 'HR_PEOPLE', name: 'Nhân sự mới', formCount: 1 });
  });

  it('given an empty group without forms, when update is requested, then update succeeds', async () => {
    const { service, groups, forms } = createService();
    const id = new Types.ObjectId();
    const save = vi.fn().mockResolvedValue(undefined);
    groups.findById.mockReturnValue(query({ _id: id, code: 'IT', name: 'CNTT', isActive: true, sortOrder: 0, save }));
    forms.distinct.mockResolvedValue([]);

    const result = await service.update(
      { user: { id: new Types.ObjectId().toString() } } as never,
      id.toString(),
      { name: 'Hỗ trợ CNTT', isActive: false },
    );

    expect(save).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ id: id.toString(), name: 'Hỗ trợ CNTT', isActive: false, formCount: 0 });
  });

  it('given an existing group, when findOne is requested, then returns group detail with distinct formCount', async () => {
    const { service, groups, forms } = createService();
    const id = new Types.ObjectId();
    groups.findById.mockReturnValue(query({
      _id: id,
      code: 'HR',
      name: 'Nhân sự',
      description: 'Biểu mẫu nhân sự',
      isActive: true,
      sortOrder: 0,
    }));
    forms.distinct.mockResolvedValue(['DON_XIN_NGHI_PHEP', 'DE_NGHI_TANG_LUONG']);

    const result = await service.findOne(id.toString());

    expect(result).toMatchObject({
      id: id.toString(),
      code: 'HR',
      name: 'Nhân sự',
      description: 'Biểu mẫu nhân sự',
      isActive: true,
      formCount: 2,
    });
  });

  it('given an inactive group, when a form is assigned to it, then the assignment is rejected', async () => {
    const { service, groups } = createService();
    groups.findOne.mockReturnValue(query(null));

    await expect(service.requireAssignable(new Types.ObjectId().toString()))
      .rejects.toBeInstanceOf(ConflictException);
  });
});
