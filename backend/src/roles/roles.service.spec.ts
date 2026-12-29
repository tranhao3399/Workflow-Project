import { describe, expect, it, vi } from 'vitest';
import { UserRole } from '../users/enums/user-role.enum.js';
import { RolesService } from './roles.service.js';

function operation() {
  return { exec: vi.fn().mockResolvedValue(undefined) };
}

function migrationDatabase() {
  let completed = false;
  const migrations = {
    findOne: vi.fn().mockImplementation(async () => completed ? { _id: 'roles.permissions.v1' } : null),
    updateOne: vi.fn().mockImplementation(async () => { completed = true; }),
  };
  return { db: { collection: vi.fn().mockReturnValue(migrations) }, migrations };
}

describe('RolesService system-role permission migration', () => {
  it('given existing system roles, when initialization runs twice, then migration runs once and restart only seeds missing roles', async () => {
    const { db, migrations } = migrationDatabase();
    const model = {
      db,
      exists: vi.fn().mockResolvedValue(true),
      updateMany: vi.fn().mockImplementation(operation),
      updateOne: vi.fn().mockImplementation(operation),
    };
    const service = new RolesService(
      model as never,
      {} as never,
      {} as never,
    );

    await service.onModuleInit();

    expect(model.updateOne).toHaveBeenCalledWith(
      { key: UserRole.ADMIN },
      { $setOnInsert: expect.objectContaining({ permissionKeys: expect.arrayContaining(['WORKSPACE_MODULE.UPDATE']) }) },
      { upsert: true, timestamps: false },
    );
    expect(model.updateOne).toHaveBeenCalledWith(
      { key: UserRole.MANAGER, isSystem: true },
      { $addToSet: { permissionKeys: 'EMPLOYEE.VIEW' } },
    );
    expect(model.updateOne).toHaveBeenCalledWith(
      { key: UserRole.DIRECTOR, isSystem: true },
      { $addToSet: { permissionKeys: { $each: ['EMPLOYEE.VIEW', 'EMPLOYEE.VIEW_ALL', 'DEPARTMENT.VIEW', 'DEPARTMENT.VIEW_ALL', 'JOB_TITLE.VIEW', 'REQUESTS.VIEW_ALL'] } } },
    );
    expect(model.updateOne).toHaveBeenCalledWith(
      { key: UserRole.ACCOUNTANT, isSystem: true },
      { $pull: { permissionKeys: 'REQUESTS.VIEW_ALL' } },
    );
    expect(migrations.updateOne).toHaveBeenCalledOnce();
    model.updateOne.mockClear();
    model.updateMany.mockClear();

    // A fresh service instance represents a backend restart after GUI permission edits.
    await new RolesService(model as never, {} as never, {} as never).onModuleInit();

    expect(model.updateMany).not.toHaveBeenCalled();
    expect(model.updateOne).toHaveBeenCalledTimes(5);
    for (const [, update, options] of model.updateOne.mock.calls) {
      expect(Object.keys(update)).toEqual(['$setOnInsert']);
      expect(options).toEqual({ upsert: true, timestamps: false });
    }
    expect(migrations.updateOne).toHaveBeenCalledOnce();
  });

  it('gộp các quyền tách lẻ cũ sang quyền chỉnh sửa hợp nhất và gỡ các quyền đã bỏ khi khởi tạo module', async () => {
    const customRoleId = '64b64b64b64b64b64b64b901';
    const updateOne = vi.fn().mockImplementation(operation);
    const model = {
      db: migrationDatabase().db,
      exists: vi.fn()
        .mockResolvedValueOnce(false),
      updateMany: vi.fn().mockImplementation(operation),
      updateOne,
      find: vi.fn().mockReturnValue({
        exec: vi.fn().mockResolvedValue([
          {
            _id: customRoleId,
            key: 'HR_STAFF',
            permissionKeys: [
              'NOTIFICATION.VIEW',
              'USER.VIEW',
              'USER.CHANGE_STATUS',
              'USER.LINK_EMPLOYEE',
              'USER.MANAGE_ROLES',
              'ROLE.VIEW',
              'ROLE.MANAGE_PERMISSIONS',
              'ROLE.CHANGE_STATUS',
              'FORM_BUILDER.VIEW',
              'FORM_BUILDER.CHANGE_STATUS',
              'WORKFLOW_BUILDER.VIEW',
              'WORKFLOW_BUILDER.CHANGE_STATUS',
              'REQUESTS.VIEW_OWN',
              'REQUESTS.MANAGE_OWN',
              'REQUESTS.VIEW_SCOPE',
              'REQUESTS.VOID',
              'APPROVALS.VIEW_ASSIGNED',
              'APPROVALS.APPROVE_ASSIGNED',
              'APPROVAL.REASSIGN',
              'REQUESTS.CREATE',
              'REQUESTS.SUBMIT',
              'EMPLOYEE.VIEW',
              'EMPLOYEE.CHANGE_STATUS',
              'EMPLOYEE.UPLOAD_AVATAR',
              'DEPARTMENT.VIEW',
              'DEPARTMENT.MANAGE_POSITIONS',
              'JOB_TITLE.VIEW',
              'JOB_TITLE.CHANGE_STATUS',
              'POSITION.CREATE',
            ],
          },
        ]),
      }),
    };
    const service = new RolesService(
      model as never,
      {} as never,
      {} as never,
    );

    await service.onModuleInit();

    expect(model.updateMany).toHaveBeenCalledWith(
      {
        key: { $ne: UserRole.EMPLOYEE },
        $or: [
          { key: { $in: [UserRole.MANAGER, UserRole.ACCOUNTANT, UserRole.DIRECTOR] } },
          { permissionKeys: 'APPROVALS.REASSIGN' },
        ],
      },
      { $addToSet: { permissionKeys: 'APPROVALS.HANDLE' } },
    );

    expect(updateOne).toHaveBeenCalledWith(
      { _id: customRoleId },
      {
        $set: {
          permissionKeys: [
            'USER.VIEW',
            'USER.UPDATE',
            'EMPLOYEE.VIEW',
            'EMPLOYEE.UPDATE',
            'DEPARTMENT.VIEW',
            'DEPARTMENT.UPDATE',
            'JOB_TITLE.VIEW',
            'JOB_TITLE.CREATE',
            'JOB_TITLE.UPDATE',
            'APPROVALS.HANDLE',
            'FORM_BUILDER.VIEW',
            'FORM_BUILDER.PUBLISH',
            'WORKFLOW_BUILDER.VIEW',
            'WORKFLOW_BUILDER.PUBLISH',
            'ROLE.VIEW',
            'ROLE.UPDATE',
          ],
        },
      },
    );
  });

  it('bảng phân quyền giữ lại đúng 3 khung vận hành và bỏ quyền Chuyển người phê duyệt khỏi nhóm Phiếu yêu cầu', async () => {
    const { PERMISSION_REGISTRY } = await import('./permission-registry.js');
    const keys = new Set<string>(PERMISSION_REGISTRY.map((item) => item.key));

    expect(keys.has('REQUESTS.MANAGE_OWN')).toBe(false);
    expect(keys.has('REQUESTS.VIEW_SCOPE')).toBe(false);
    expect(keys.has('REQUESTS.VOID')).toBe(false);
    expect(keys.has('APPROVALS.VIEW_ASSIGNED')).toBe(false);
    expect(keys.has('APPROVALS.APPROVE_ASSIGNED')).toBe(false);
    expect(keys.has('APPROVALS.REASSIGN')).toBe(false);
    expect(keys.has('DASHBOARD.VIEW')).toBe(false);
    expect(keys.has('APPROVALS.HANDLE')).toBe(true);
    expect(PERMISSION_REGISTRY.some((item) => String(item.module) === 'DASHBOARD')).toBe(false);

    const requestPermissions = PERMISSION_REGISTRY.filter((item) => item.module === 'REQUESTS');
    expect(requestPermissions.map((item) => item.key)).toEqual([
      'APPROVALS.HANDLE',
      'REQUESTS.VIEW_ALL',
    ]);
    expect(PERMISSION_REGISTRY.some((item) => String(item.module) === 'APPROVALS')).toBe(false);
  });
});
