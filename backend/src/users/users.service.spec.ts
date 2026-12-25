import { describe, expect, it, vi } from 'vitest';
import { UsersService } from './users.service.js';
import { Types } from 'mongoose';
import * as bcrypt from 'bcrypt';
import { DEFAULT_SECURITY_SETTINGS } from '../settings/schemas/system-setting.schema.js';

describe('UsersService deactivation with approval tasks', () => {
  function setup(pending: boolean) {
    const userId = new Types.ObjectId();
    const roleId = new Types.ObjectId();
    const account = { _id: userId, id: userId.toString(), email: 'approver@example.com', roleIds: [roleId], isActive: true };
    const session = {};
    const query = <T>(value: T) => ({ session: vi.fn().mockReturnThis(), exec: vi.fn().mockResolvedValue(value) });
    const users = { findById: vi.fn().mockReturnValue(query(account)), findOneAndUpdate: vi.fn().mockReturnValue(query({ ...account, isActive: false })), db: { transaction: vi.fn(async (work: (active: object) => Promise<unknown>) => work(session)) } };
    const sessions = { updateMany: vi.fn().mockReturnValue(query({ modifiedCount: 1 })) };
    const tasks = { exists: vi.fn().mockReturnValue(query(pending ? { _id: new Types.ObjectId() } : null)) };
    const service = new UsersService(users as never, {} as never, {
      find: vi.fn().mockReturnValue(query([{ _id: roleId, key: 'APPROVER', name: 'Approver', isActive: true }])),
      exists: vi.fn().mockResolvedValue(false),
    } as never, sessions as never, {} as never, {} as never, { record: vi.fn() } as never, {} as never, tasks as never);
    return { service, users, sessions, tasks, userId, session };
  }

  it.each([false, true])('given pending approval work, when deactivating with password reset=%s, then reject before account or session writes', async (resetPassword) => {
    const { service, users, sessions, userId } = setup(true);
    await expect(service.updateManagedAccount({} as never, userId.toString(), {
      isActive: false, ...(resetPassword ? { newPassword: 'NewPassword123' } : {}),
    })).rejects.toMatchObject({ status: 409, response: { code: 'USER_HAS_PENDING_APPROVALS' } });
    expect(users.findOneAndUpdate).not.toHaveBeenCalled();
    expect(sessions.updateMany).not.toHaveBeenCalled();
  });

  it('given no pending approval work, when deactivating, then check tasks and revoke sessions in the same transaction', async () => {
    const { service, tasks, users, sessions, userId, session } = setup(false);
    expect(await service.updateManagedAccount({} as never, userId.toString(), { isActive: false })).toMatchObject({ isActive: false });
    expect(tasks.exists).toHaveBeenCalledWith({ assigneeUserId: userId, status: 'PENDING' });
    expect(users.findOneAndUpdate.mock.calls[0][2]).toMatchObject({ session });
    expect(sessions.updateMany.mock.calls[0][2]).toEqual({ session });
  });
});

describe('UsersService credential replacement', () => {
  function setup(expectedResult = true) {
    const userId = new Types.ObjectId();
    const session = {};
    const account = { _id: userId, id: userId.toString(), passwordVersion: 8 };
    const query = <T>(value: T) => ({ select: vi.fn().mockReturnThis(), exec: vi.fn().mockResolvedValue(value) });
    const findOneAndUpdate = vi.fn().mockReturnValue(query(expectedResult ? account : null));
    const transaction = vi.fn(async (work) => work(session));
    const sessions = { updateMany: vi.fn().mockReturnValue(query({ modifiedCount: 1 })) };
    const resets = { updateMany: vi.fn().mockReturnValue(query({ modifiedCount: 1 })) };
    const service = new UsersService(
      { findOneAndUpdate, db: { transaction } } as never, {} as never, {} as never,
      sessions as never, {} as never, {} as never, {} as never, resets as never, {} as never,
    );
    return { service, userId, session, findOneAndUpdate, transaction, sessions, resets };
  }

  it('given matching credential version, when replacing a password, then update credentials and invalidate older sessions and recovery proofs in one transaction', async () => {
    const { service, userId, session, findOneAndUpdate, transaction, sessions, resets } = setup();
    await service.resetPasswordFromForgotPassword(userId.toString(), 'NewPassword123', 7);
    expect(transaction).toHaveBeenCalledOnce();
    expect(findOneAndUpdate).toHaveBeenCalledWith(
      { _id: userId.toString(), isActive: true, passwordVersion: 7 },
      expect.objectContaining({ $inc: { passwordVersion: 1 } }),
      expect.objectContaining({ session }),
    );
    expect(sessions.updateMany.mock.calls[0][2]).toEqual({ session });
    expect(resets.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ userId, status: { $in: ['PENDING', 'VERIFIED'] }, $or: [{ passwordVersion: { $lt: 8 } }, { passwordVersion: { $exists: false } }] }),
      expect.objectContaining({ $set: expect.objectContaining({ status: 'INVALIDATED' }) }),
      { session },
    );
  });

  it('given stale authorization, when replacing a password, then leave credentials and recovery records unchanged', async () => {
    const { service, userId, sessions, resets } = setup(false);
    expect(await service.resetPasswordFromForgotPassword(userId.toString(), 'NewPassword123', 7)).toBeNull();
    expect(sessions.updateMany).not.toHaveBeenCalled();
    expect(resets.updateMany).not.toHaveBeenCalled();
  });

  it('given an existing token-consumption transaction, when replacing credentials, then reuse its session without nesting transactions', async () => {
    const { service, userId, session, transaction, resets } = setup();
    await service.resetPasswordFromForgotPassword(userId.toString(), 'NewPassword123', 7, session as never);
    expect(transaction).not.toHaveBeenCalled();
    expect(resets.updateMany.mock.calls[0][2]).toEqual({ session });
  });
});

describe('UsersService configured password policy', () => {
  function setup(security = { ...DEFAULT_SECURITY_SETTINGS, minPasswordLength: 12 }) {
    const role = { _id: new Types.ObjectId(), key: 'EMPLOYEE', name: 'Nhân viên', isActive: true, permissionKeys: [] };
    const query = <T>(value: T) => ({ select: vi.fn().mockReturnThis(), exec: vi.fn().mockResolvedValue(value) });
    const userModel = {
      create: vi.fn().mockImplementation(async (input) => ({ ...input, _id: new Types.ObjectId(), createdAt: new Date(), updatedAt: new Date() })),
      findOne: vi.fn().mockReturnValue(query(null)),
      findById: vi.fn(),
    };
    const getCached = vi.fn().mockReturnValue({ security });
    const service = new UsersService(
      userModel as never, {} as never,
      { find: vi.fn().mockReturnValue(query([role])) } as never,
      {} as never, {} as never, {} as never,
      { record: vi.fn().mockResolvedValue(undefined) } as never,
      {} as never, {} as never, undefined, { getCached } as never,
    );
    return { service, userModel, getCached, input: { email: 'staff@example.com', temporaryPassword: 'Short123', roleIds: [role._id.toString()], isActive: true } };
  }

  it('given minimum length 12, when admin creates or resets with an 8-character password, then reject before writing account data', async () => {
    const { service, userModel, input } = setup();
    await expect(service.createManagedAccount({} as never, input)).rejects.toMatchObject({ status: 400, message: 'Mật khẩu phải có ít nhất 12 ký tự.' });
    await expect(service.updateManagedAccount({} as never, new Types.ObjectId().toString(), { newPassword: input.temporaryPassword })).rejects.toMatchObject({ status: 400 });
    expect(userModel.create).not.toHaveBeenCalled();
    expect(userModel.findById).not.toHaveBeenCalled();
  });

  it('given an updated minimum length, when admin retries with a compliant password, then create using bcrypt rounds 12 and return no password hash', async () => {
    const { service, userModel, input, getCached } = setup();
    getCached.mockReturnValue({ security: { ...DEFAULT_SECURITY_SETTINGS, minPasswordLength: 15 } });
    input.temporaryPassword = 'LongPassword12345';
    const result = await service.createManagedAccount({} as never, input);
    const stored = userModel.create.mock.calls[0][0];
    expect(await bcrypt.compare(input.temporaryPassword, stored.passwordHash)).toBe(true);
    expect(bcrypt.getRounds(stored.passwordHash)).toBe(12);
    expect(result).not.toHaveProperty('passwordHash');
  });

  it('given optional complexity disabled and minimum 6, when admin creates a lowercase password, then obey settings instead of a fixed DTO policy', async () => {
    const { service, input } = setup({ ...DEFAULT_SECURITY_SETTINGS, minPasswordLength: 6, requireUppercase: false, requireNumber: false });
    await expect(service.createManagedAccount({} as never, { ...input, temporaryPassword: 'abcdef' })).resolves.toMatchObject({ email: input.email });
  });
});

describe('UsersService managed scope', () => {
  it.each([
    { key: 'ADMIN', permissions: [], active: true, manager: false, departmentHead: false, expected: false },
    { key: 'DIRECTOR', permissions: [], active: true, manager: false, departmentHead: false, expected: false },
    { key: 'CEO', permissions: [], active: true, manager: false, departmentHead: false, expected: false },
    { key: 'CUSTOM', permissions: ['REQUESTS.VIEW_ALL'], active: true, manager: false, departmentHead: false, expected: true },
    { key: 'CUSTOM', permissions: ['REQUESTS.VIEW_ALL'], active: false, manager: false, departmentHead: false, expected: false },
    { key: 'HR', permissions: ['EMPLOYEE.VIEW_ALL'], active: true, manager: false, departmentHead: false, expected: false },
    { key: 'CUSTOM', permissions: [], active: true, manager: true, departmentHead: false, expected: true },
    { key: 'CUSTOM', permissions: [], active: true, manager: false, departmentHead: true, expected: true },
  ])('given $key with permissions $permissions and actual manager=$manager / department head=$departmentHead, when resolving scope, then managed scope is $expected', async (testCase) => {
    const roleId = new Types.ObjectId();
    const userId = new Types.ObjectId();
    const employeeId = new Types.ObjectId();
    const query = <T>(value: T) => ({ select: vi.fn().mockReturnThis(), lean: vi.fn().mockReturnThis(), exec: vi.fn().mockResolvedValue(value) });
    const service = new UsersService(
      { findById: vi.fn().mockReturnValue(query({ _id: userId, id: userId.toString(), email: 'staff@example.com', employeeId, roleIds: [roleId] })) } as never,
      { findById: vi.fn().mockReturnValue(query(null)), exists: vi.fn().mockResolvedValue(testCase.manager) } as never,
      { find: vi.fn().mockReturnValue(query([{ _id: roleId, key: testCase.key, isActive: testCase.active, permissionKeys: testCase.permissions }])) } as never,
      {} as never,
      { exists: vi.fn().mockResolvedValue(testCase.departmentHead) } as never,
      {} as never, {} as never, {} as never, {} as never,
    );
    expect((await service.findSafeByIdWithPermissions(userId.toString())).hasManagedScope).toBe(testCase.expected);
  });
});

describe('UsersService atomic role changes', () => {
  function setup() {
    const roleA = { _id: new Types.ObjectId(), key: 'A', isActive: true };
    const roleB = { _id: new Types.ObjectId(), key: 'B', isActive: true };
    const roleC = { _id: new Types.ObjectId(), key: 'C', isActive: true };
    const allRoles = [roleA, roleB, roleC];
    const userId = new Types.ObjectId();
    const live = { _id: userId, id: userId.toString(), email: 'staff@example.com', roleIds: [roleA._id] };
    const query = <T>(value: T) => ({ exec: vi.fn().mockResolvedValue(value) });
    const findByIdAndUpdate = vi.fn((_id: string, update: { $set?: { roleIds?: Types.ObjectId[] }; $addToSet?: { roleIds: { $each: Types.ObjectId[] } } }) => ({
      exec: async () => {
        if (update.$set?.roleIds) live.roleIds = update.$set.roleIds;
        for (const id of update.$addToSet?.roleIds.$each ?? []) {
          if (!live.roleIds.some((existing) => existing.equals(id))) live.roleIds.push(id);
        }
        return { ...live, roleIds: [...live.roleIds] };
      },
    }));
    const service = new UsersService(
      { findById: vi.fn(() => query({ ...live, roleIds: [...live.roleIds] })), findByIdAndUpdate } as never,
      {} as never,
      { find: vi.fn((filter: { _id: { $in: Array<string | Types.ObjectId> } }) => query(allRoles.filter((role) => filter._id.$in.some((id) => role._id.toString() === id.toString())))) } as never,
      {} as never, {} as never, {} as never, { record: vi.fn() } as never, {} as never, {} as never,
    );
    return { service, live, roleB, roleC };
  }

  it('given concurrent role additions from stale snapshots, when both complete, then preserve both roles without duplicates', async () => {
    const { service, live, roleB, roleC } = setup();
    await Promise.all([
      service.addManagedRoles({} as never, live.id, [roleB._id.toString()]),
      service.addManagedRoles({} as never, live.id, [roleC._id.toString()]),
    ]);
    expect(live.roleIds.map(String)).toEqual(expect.arrayContaining([roleB._id.toString(), roleC._id.toString()]));
    expect(live.roleIds).toHaveLength(3);
  });
});

describe('UsersService login failure tracking', () => {
  it('enables Mongoose update pipeline when atomically recording a failed login', async () => {
    const updatedUser = { id: '64b64b64b64b64b64b64b640', failedLoginCount: 1 };
    const exec = vi.fn().mockResolvedValue(updatedUser);
    const findByIdAndUpdate = vi.fn().mockReturnValue({ exec });
    const service = new UsersService(
      { findByIdAndUpdate } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never, {} as never, {} as never,
    );
    const now = new Date('2026-10-28T03:00:00.000Z');
    const windowStart = new Date('2026-10-28T02:45:00.000Z');
    const lockedUntil = new Date('2026-10-28T03:10:00.000Z');

    const result = await service.recordLoginFailure(
      updatedUser.id,
      now,
      windowStart,
      lockedUntil,
    );

    expect(result).toBe(updatedUser);
    expect(findByIdAndUpdate).toHaveBeenCalledWith(
      updatedUser.id,
      expect.any(Array),
      { returnDocument: 'after', updatePipeline: true },
    );
    expect(exec).toHaveBeenCalledOnce();
  });
});

describe('UsersService server-side pagination', () => {
  it('áp dụng sắp xếp theo mã nhân viên trước khi phân trang tại MongoDB', async () => {
    const aggregateExec = vi.fn().mockResolvedValue([]);
    const aggregate = vi.fn().mockReturnValue({ exec: aggregateExec });
    const countExec = vi.fn().mockResolvedValue(125);
    const countDocuments = vi.fn().mockReturnValue({ exec: countExec });
    const service = new UsersService(
      { aggregate, countDocuments } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never, {} as never, {} as never,
    );

    const result = await service.findAllSafe({
      page: 3,
      limit: 20,
      sortBy: 'employeeCode',
      sortOrder: 'asc',
    });

    const pipeline = aggregate.mock.calls[0][0] as Array<Record<string, unknown>>;
    expect(pipeline).toContainEqual({ $sort: { 'employeeProfile.employeeCode': 1, _id: 1 } });
    expect(pipeline).toContainEqual({ $skip: 40 });
    expect(pipeline).toContainEqual({ $limit: 20 });
    expect(result.pagination).toEqual({ page: 3, limit: 20, total: 125, totalPages: 7 });
  });

  it('trả về danh sách tùy chọn nhân viên kèm phòng ban, chức danh và lọc trùng liên kết', async () => {
    const deptId = '64b64b64b64b64b64b64b601';
    const posId = '64b64b64b64b64b64b64b602';
    const emp1Id = '64b64b64b64b64b64b64b611';
    const emp2Id = '64b64b64b64b64b64b64b612';
    const chain = <T>(value: T) => ({
      select: vi.fn().mockReturnThis(),
      sort: vi.fn().mockReturnThis(),
      lean: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(value) }),
    });
    const service = new UsersService(
      { find: vi.fn().mockReturnValue(chain([{ _id: 'u1', employeeId: emp1Id }])) } as never,
      {
        find: vi.fn().mockReturnValue(chain([
          { _id: emp1Id, employeeCode: 'NV-001', fullName: 'Nguyễn Văn A', workEmail: 'a@example.com', departmentId: deptId, positionId: posId, isActive: true },
          { _id: emp2Id, employeeCode: 'NV-002', fullName: 'Trần Minh B', workEmail: 'b@example.com', departmentId: deptId, positionId: posId, isActive: true },
        ])),
      } as never,
      {} as never,
      {} as never,
      { find: vi.fn().mockReturnValue(chain([{ _id: deptId, name: 'Kinh doanh' }])) } as never,
      { find: vi.fn().mockReturnValue(chain([{ _id: posId, name: 'Chuyên viên' }])) } as never,
      {} as never, {} as never, {} as never,
    );

    const options = await service.findEmployeeOptions({ availableOnly: true });

    expect(options).toEqual([
      {
        id: emp2Id,
        employeeCode: 'NV-002',
        fullName: 'Trần Minh B',
        workEmail: 'b@example.com',
        department: 'Kinh doanh',
        position: 'Chuyên viên',
        isActive: true,
      },
    ]);
  });

  it('chỉ ghi nhận trường thực sự thay đổi vào nhật ký khi cập nhật tài khoản', async () => {
    const userId = '64b64b64b64b64b64b64b701';
    const roleId = { toString: () => '64b64b64b64b64b64b64b801' };
    const roleDoc = { _id: roleId, key: 'DIRECTOR', name: 'Giám đốc', isActive: true };
    const existingUser = {
      id: userId,
      _id: { toString: () => userId },
      email: 'director@nexasport.vn',
      roleIds: [roleId],
      isActive: true,
      employeeId: null,
    };
    const updatedUser = {
      ...existingUser,
      email: 'director.new@nexasport.vn',
    };
    const record = vi.fn().mockResolvedValue(undefined);
    const service = new UsersService(
      {
        findById: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(existingUser) }),
        findOne: vi.fn().mockReturnValue({ select: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(null) }) }),
        findByIdAndUpdate: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(updatedUser) }),
      } as never,
      {} as never,
      {
        find: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue([roleDoc]) }),
        exists: vi.fn().mockResolvedValue(false),
      } as never,
      {} as never,
      {} as never,
      {} as never,
      { record } as never, {} as never, {} as never,
    );

    await service.updateManagedAccount(
      { user: { id: 'admin-1' } } as never,
      userId,
      {
        email: 'director.new@nexasport.vn',
        roleIds: ['64b64b64b64b64b64b64b801'],
        isActive: true,
      },
    );

    expect(record).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        action: 'USER.UPDATED',
        changes: {
          before: { email: 'director@nexasport.vn' },
          after: { email: 'director.new@nexasport.vn' },
        },
      }),
      undefined,
    );
  });

  it('trả về thông tin nhân viên, phân cấp phòng ban, quản lý trực tiếp và quỹ phép năm cho /auth/me', async () => {
    const userId = '64b64b64b64b64b64b64b901';
    const empId = '64b64b64b64b64b64b64b902';
    const managerId = '64b64b64b64b64b64b64b903';
    const deptId = '64b64b64b64b64b64b64b904';
    const workUnitId = '64b64b64b64b64b64b64b905';
    const posId = '64b64b64b64b64b64b64b906';
    const roleId = { toString: () => '64b64b64b64b64b64b64b907' };

    const leanQuery = <T>(value: T) => ({
      select: vi.fn().mockReturnValue({
        lean: vi.fn().mockReturnValue({
          exec: vi.fn().mockResolvedValue(value),
        }),
      }),
    });

    const userDoc = {
      id: userId,
      _id: { toString: () => userId },
      email: 'staff@nexasport.vn',
      roleIds: [roleId],
      isActive: true,
      employeeId: { toString: () => empId },
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      updatedAt: new Date('2026-01-01T00:00:00.000Z'),
    };
    const roleDoc = {
      _id: roleId,
      key: 'EMPLOYEE',
      name: 'Nhân viên',
      permissionKeys: [],
      isActive: true,
    };
    const empDoc = {
      _id: { toString: () => empId },
      employeeCode: 'NV-100',
      fullName: 'Lê Minh Tâm',
      workEmail: 'staff@nexasport.vn',
      phone: '0901234567',
      address: '183 Đường Nội bộ NexaSport',
      dateOfBirth: new Date('1986-04-10T00:00:00.000Z'),
      gender: 'MALE',
      citizenId: '079086001234',
      annualLeaveDays: 11,
      departmentId: deptId,
      workUnitId,
      positionId: posId,
      managerId,
    };
    const managerDoc = {
      _id: { toString: () => managerId },
      fullName: 'Nguyễn Quản Lý',
      employeeCode: 'NV-010',
    };

    const departmentsMap = new Map<string, Record<string, unknown>>([
      [workUnitId, { _id: { toString: () => workUnitId }, code: 'CMP', name: 'NexaSport', unitType: 'COMPANY' }],
      [deptId, { _id: { toString: () => deptId }, code: 'IT', name: 'Kỹ thuật', unitType: 'DEPARTMENT' }],
    ]);

    const requestModel = {
      exists: vi.fn().mockResolvedValue(null),
      find: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnValue({
          sort: vi.fn().mockReturnValue({
            lean: vi.fn().mockReturnValue({
              exec: vi.fn().mockResolvedValue([
                {
                  _id: { toString: () => '64b64b64b64b64b64b64b999' },
                  requestNo: 'NP-000001',
                  title: 'Xin nghỉ phép 1 ngày',
                  status: 'APPROVED',
                  formData: { so_ngay_nghi: 1 },
                  leaveDeductionApplied: { fieldKey: 'so_ngay_nghi', days: 1, deductedAt: new Date() },
                },
              ]),
            }),
          }),
        }),
      }),
    };

    const service = new UsersService(
      { findById: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(userDoc) }) } as never,
      {
        findById: vi.fn((id: unknown) =>
          leanQuery(String(id) === managerId ? managerDoc : empDoc),
        ),
        exists: vi.fn().mockResolvedValue(null),
      } as never,
      { find: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue([roleDoc]) }) } as never,
      {} as never,
      {
        findById: vi.fn((id: unknown) => leanQuery(departmentsMap.get(String(id)) ?? null)),
        exists: vi.fn().mockResolvedValue(null),
      } as never,
      { findById: vi.fn().mockReturnValue(leanQuery({ _id: posId, name: 'Kỹ sư phần mềm' })) } as never,
      {} as never,
      {} as never, {} as never, requestModel as never,
    );

    const profile = await service.findSafeByIdWithPermissions(userId);

    expect(profile.gender).toBe('MALE');
    expect(profile.citizenId).toBe('079086001234');
    expect(profile.address).toBe('183 Đường Nội bộ NexaSport');
    expect(profile.directManager).toEqual({
      id: managerId,
      fullName: 'Nguyễn Quản Lý',
      employeeCode: 'NV-010',
    });
    expect(profile.departmentHierarchy?.map((item) => item.name)).toEqual(['NexaSport', 'Kỹ thuật']);
    expect(profile.annualLeave?.totalDays).toBe(12);
    expect(profile.annualLeave?.usedDays).toBe(1);
    expect(profile.annualLeave?.remainingDays).toBe(11);
    expect(profile.annualLeave?.history).toHaveLength(1);
  });
});
