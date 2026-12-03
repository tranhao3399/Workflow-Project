import { describe, expect, it, vi } from 'vitest';
import { UsersService } from './users.service.js';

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
      {} as never,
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
      {} as never,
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
      {} as never,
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
      { record } as never,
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
      requestModel as never,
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
