import { Types } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { UsersService } from './users.service.js';

function setup(employeeState: 'active' | 'inactive' | 'missing') {
  const employee = { _id: new Types.ObjectId(), employeeCode: 'REVIEW_EMPLOYEE', fullName: 'Nhân viên kiểm thử', departmentId: new Types.ObjectId(), positionId: new Types.ObjectId(), isActive: employeeState === 'active' };
  const role = { _id: new Types.ObjectId(), key: 'EMPLOYEE', isActive: true, permissionKeys: [] };
  const query = <T>(value: T) => ({ select: vi.fn().mockReturnThis(), lean: vi.fn().mockReturnThis(), exec: vi.fn().mockResolvedValue(value) });
  const userModel = {
    create: vi.fn(async (input: Record<string, unknown>) => { const id = new Types.ObjectId(); return { ...input, _id: id, id: id.toString() }; }),
    exists: vi.fn().mockResolvedValue(null),
    findOne: vi.fn().mockReturnValue(query(null)),
  };
  const audit = { record: vi.fn().mockResolvedValue(undefined) };
  const service = new UsersService(
    userModel as never,
    { findById: vi.fn().mockReturnValue(query(employeeState === 'missing' ? null : employee)), find: vi.fn().mockReturnValue(query([employee])) } as never,
    { find: vi.fn().mockReturnValue(query([role])) } as never,
    {} as never, { find: vi.fn().mockReturnValue(query([])) } as never,
    { find: vi.fn().mockReturnValue(query([])) } as never,
    audit as never, {} as never, {} as never,
  );
  const input = { employeeId: employee._id.toString(), email: 'review@example.test', temporaryPassword: 'ReviewPassword123', roleIds: [role._id.toString()], isActive: true };
  return { service, employee, userModel, audit, input };
}

describe('Managed account employee eligibility', () => {
  it.each(['inactive', 'missing'] as const)('given an %s employee, when creating an account, then reject with 400 before creating or auditing it', async (state) => {
    const { service, input, userModel, audit } = setup(state);
    await expect(service.createManagedAccount({} as never, input)).rejects.toMatchObject({ status: 400, message: 'Nhân viên không tồn tại hoặc đã ngưng hoạt động.' });
    expect(userModel.create).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('given an active employee, when creating an account, then keep the valid link and return no password hash', async () => {
    const { service, input, employee, userModel } = setup('active');
    const result = await service.createManagedAccount({} as never, input);
    expect(result).toMatchObject({ employeeId: employee._id.toString(), fullName: employee.fullName, isActive: true });
    expect(userModel.create.mock.calls[0][0].employeeId).toEqual(employee._id);
    expect(result).not.toHaveProperty('passwordHash');
  });

  it('given no employee link, when creating an independent account, then keep that supported behavior', async () => {
    const { service, input, userModel } = setup('missing');
    const result = await service.createManagedAccount({} as never, { ...input, employeeId: undefined });
    expect(result.email).toBe(input.email);
    expect(userModel.create.mock.calls[0][0]).not.toHaveProperty('employeeId');
  });
});
