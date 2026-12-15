import { describe, expect, it, vi } from 'vitest';
import { EmployeesService } from './employees.service.js';
import { ListEmployeesDto } from './dto/list-employees.dto.js';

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

type DescendantResolver = {
  descendantUnitIds(rootId: string): Promise<string[]>;
};

type ManagerValidator = {
  ensureManagerIsValid(managerId?: string, employeeId?: string): Promise<void>;
};

describe('EmployeesService organization-unit filtering', () => {
  it('given departments sharing a name, when filtering employees by department name, then include every matching identifier while retaining actor scope', async () => {
    const list = {
      select: vi.fn().mockReturnThis(), sort: vi.fn().mockReturnThis(),
      skip: vi.fn().mockReturnThis(), limit: vi.fn().mockReturnThis(),
      populate: vi.fn().mockReturnThis(), lean: vi.fn().mockReturnThis(),
      exec: vi.fn().mockResolvedValue([]),
    };
    const employees = { find: vi.fn().mockReturnValue(list), countDocuments: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(0) }) };
    const departments = { find: vi.fn().mockReturnValue(query([])) };
    departments.find.mockReturnValueOnce(query([{ _id: 'department-a' }, { _id: 'department-b' }]));
    const service = new EmployeesService(
      employees as never, departments as never, { find: vi.fn().mockReturnValue(query([])) } as never, {} as never,
      { findLinksByEmployeeIds: vi.fn().mockResolvedValue(new Map()) } as never, {} as never,
      { employeeFilter: vi.fn().mockResolvedValue({ departmentId: 'department-a' }) } as never,
      {} as never, {} as never,
    );
    await service.findAll('scoped-user', Object.assign(new ListEmployeesDto(), { department: 'Phòng kinh doanh' }));
    expect(departments.find).toHaveBeenCalledWith({ nameNormalized: 'phong kinh doanh' });
    expect(employees.find).toHaveBeenCalledWith({ $and: [
      { departmentId: { $in: ['department-a', 'department-b'] } }, { departmentId: 'department-a' },
    ] });
  });

  it('given a region with stores, when descendant unit identifiers are resolved, then the region and every nested store are included once', async () => {
    const descendants = new Map<string, string[]>([
      ['region', ['store-1', 'store-2']],
      ['store-1', ['counter-1']],
      ['store-2', []],
      ['counter-1', []],
    ]);
    const departments = {
      findById: vi.fn().mockReturnValue(query({ _id: 'region' })),
      find: vi
        .fn()
        .mockImplementation((filter: { parentId: { $in: string[] } }) =>
          query(
            filter.parentId.$in
              .flatMap((id) => descendants.get(id) ?? [])
              .map((_id) => ({ _id })),
          ),
        ),
    };
    const service = new EmployeesService(
      {} as never,
      departments as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const result = await (
      service as unknown as DescendantResolver
    ).descendantUnitIds('region');

    expect(result).toEqual(['region', 'store-1', 'store-2', 'counter-1']);
  });
});

describe('EmployeesService manager hierarchy validation', () => {
  it('given an existing manager cycle, when a manager is validated for a new employee, then validation stops and rejects the cycle', async () => {
    const employees = {
      exists: vi.fn().mockResolvedValue(true),
      findById: vi.fn().mockImplementation((id: string) =>
        query({ managerId: id === 'manager-a' ? 'manager-b' : 'manager-a' }),
      ),
    };
    const service = new EmployeesService(
      employees as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(
      (service as unknown as ManagerValidator).ensureManagerIsValid('manager-a'),
    ).rejects.toThrow('Cấu trúc quản lý nhân viên không được tạo thành vòng lặp.');
    expect(employees.findById).toHaveBeenCalledTimes(2);
  });

  it('given a manager employee whose user account lacks APPROVALS.HANDLE, when validated as direct manager, then validation rejects', async () => {
    const employees = { exists: vi.fn().mockResolvedValue(true) };
    const users = { findOne: vi.fn().mockReturnValue(query({ roleIds: ['role-employee'] })) };
    const roles = { exists: vi.fn().mockResolvedValue(null) };
    const service = new EmployeesService(
      employees as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      users as never,
      roles as never,
    );

    await expect(
      (service as unknown as ManagerValidator).ensureManagerIsValid('emp-staff'),
    ).rejects.toThrow('Quản lý trực tiếp phải là nhân viên đang hoạt động có quyền Phê duyệt phiếu.');
  });
});

describe('EmployeesService company leader display flag', () => {
  it('given employees without managerId where one manages a COMPANY unit and another holds DIRECTOR role, when formatted for display, then flags top company leaders without flagging ordinary staff', async () => {
    const companyLeaderId = '65f000000000000000000001';
    const directorId = '65f000000000000000000002';
    const staffWithoutManagerId = '65f000000000000000000003';

    const departments = {
      find: vi.fn().mockImplementation((filter: Record<string, unknown>) => {
        if ('unitType' in filter) {
          return query([{ managerEmployeeId: { toString: () => companyLeaderId } }]);
        }
        return query([]);
      }),
    };
    const roles = {
      find: vi.fn().mockReturnValue(query([{ _id: 'role-director' }])),
    };
    const users = {
      find: vi.fn().mockReturnValue(query([{ employeeId: { toString: () => directorId } }])),
    };
    const service = new EmployeesService(
      {} as never,
      departments as never,
      { find: vi.fn().mockReturnValue(query([])) } as never,
      {} as never,
      { findLinksByEmployeeIds: vi.fn().mockResolvedValue(new Map()) } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      users as never,
      roles as never,
    );

    const rows = await (
      service as unknown as {
        toDisplayMany(list: object[]): Promise<Array<Record<string, unknown>>>;
      }
    ).toDisplayMany([
      { _id: companyLeaderId, fullName: 'Tổng Giám Đốc' },
      { _id: directorId, fullName: 'Giám Đốc Điều Hành' },
      { _id: staffWithoutManagerId, fullName: 'Nhân Viên Thiếu Quản Lý' },
    ]);

    expect(rows[0]?.isCompanyLeader).toBe(true);
    expect(rows[1]?.isCompanyLeader).toBe(true);
    expect(rows[2]?.isCompanyLeader).toBeUndefined();
  });

  it('given includeChildren=false, when listing employees by workUnitId, then queries only direct unit without descending into child units', async () => {
    const findChain = {
      select: vi.fn(),
      sort: vi.fn(),
      skip: vi.fn(),
      limit: vi.fn(),
      populate: vi.fn(),
      lean: vi.fn(),
      exec: vi.fn().mockResolvedValue([]),
    };
    findChain.select.mockReturnValue(findChain);
    findChain.sort.mockReturnValue(findChain);
    findChain.skip.mockReturnValue(findChain);
    findChain.limit.mockReturnValue(findChain);
    findChain.populate.mockReturnValue(findChain);
    findChain.lean.mockReturnValue(findChain);

    const employees = {
      find: vi.fn().mockReturnValue(findChain),
      countDocuments: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue(0) }),
    };
    const departments = {
      findById: vi.fn(),
      find: vi.fn().mockReturnValue(query([])),
    };
    const roles = { find: vi.fn().mockReturnValue(query([])) };
    const service = new EmployeesService(
      employees as never,
      departments as never,
      { find: vi.fn().mockReturnValue(query([])) } as never,
      {} as never,
      { findLinksByEmployeeIds: vi.fn().mockResolvedValue(new Map()) } as never,
      {} as never,
      { employeeFilter: vi.fn().mockResolvedValue({}) } as never,
      {} as never,
      {} as never,
      undefined,
      roles as never,
    );

    await service.findAll('actor-1', {
      workUnitId: 'region-hcm',
      includeChildren: false,
      sortBy: 'fullName',
      sortOrder: 'asc',
      page: 1,
      limit: 10,
    });

    expect(departments.findById).not.toHaveBeenCalled();
    expect(employees.find).toHaveBeenCalledWith({ workUnitId: 'region-hcm' });
  });
});
