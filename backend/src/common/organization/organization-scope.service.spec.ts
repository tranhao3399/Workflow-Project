import { describe, expect, it, vi } from 'vitest';
import { OrganizationScopeService } from './organization-scope.service.js';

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

const ids = {
  hcmRegion: '64b64b64b64b64b64b64b601',
  hcmStore1: '64b64b64b64b64b64b64b602',
  hcmStore2: '64b64b64b64b64b64b64b603',
  hanoiRegion: '64b64b64b64b64b64b64b604',
  hanoiStore: '64b64b64b64b64b64b64b605',
  employee: '64b64b64b64b64b64b64b610',
  manager: '64b64b64b64b64b64b64b611',
};

function createService(options: {
  roleKey: string;
  permissionKeys?: string[];
  employeeId?: string;
  homeDepartmentId?: string;
  homeWorkUnitId?: string;
  managedRootIds?: string[];
}) {
  const users = {
    findById: vi.fn().mockReturnValue(
      query({
        employeeId: options.employeeId,
        roleIds: ['64b64b64b64b64b64b64b620'],
      }),
    ),
  };
  const roles = {
    find: vi.fn().mockReturnValue(query([{ key: options.roleKey, permissionKeys: options.permissionKeys ?? [] }])),
  };
  const employees = {
    findById: vi.fn().mockImplementation((employeeId: string) =>
      query(
        employeeId
          ? {
              _id: employeeId,
              departmentId: options.homeDepartmentId ?? ids.hcmStore1,
              ...(options.homeWorkUnitId
                ? { workUnitId: options.homeWorkUnitId }
                : {}),
            }
          : null,
      ),
    ),
  };
  const children = new Map<string, string[]>([
    [ids.hcmRegion, [ids.hcmStore1, ids.hcmStore2]],
    [ids.hanoiRegion, [ids.hanoiStore]],
  ]);
  const allDepartmentIds = Object.values(ids).filter((id) =>
    id.startsWith('64b64b64b64b64b64b64b60'),
  );
  const departments = {
    find: vi.fn().mockImplementation((filter?: Record<string, unknown>) => {
      if (!filter || Object.keys(filter).length === 0)
        return query(allDepartmentIds.map((_id) => ({ _id })));
      if ('managerEmployeeId' in filter)
        return query((options.managedRootIds ?? []).map((_id) => ({ _id })));
      const parentFilter = filter.parentId as { $in?: string[] } | undefined;
      const childIds = (parentFilter?.$in ?? []).flatMap(
        (parentId) => children.get(parentId) ?? [],
      );
      return query(childIds.map((_id) => ({ _id })));
    }),
  };
  return new OrganizationScopeService(
    users as never,
    roles as never,
    employees as never,
    departments as never,
  );
}

describe('OrganizationScopeService', () => {
  it('given a store manager, when scope is resolved, then only the managed store subtree is returned', async () => {
    const service = createService({
      roleKey: 'MANAGER',
      employeeId: ids.manager,
      managedRootIds: [ids.hcmStore1],
    });

    const scope = await service.resolve('64b64b64b64b64b64b64b630');

    expect(scope.fullAccess).toBe(false);
    expect(scope.departmentIds).toEqual([ids.hcmStore1]);
    await expect(
      service.canAccessDepartment('64b64b64b64b64b64b64b630', ids.hanoiStore),
    ).resolves.toBe(false);
  });

  it('given the Ho Chi Minh region manager, when scope is resolved, then all Ho Chi Minh stores are included and Hanoi is excluded', async () => {
    const service = createService({
      roleKey: 'MANAGER',
      employeeId: ids.manager,
      managedRootIds: [ids.hcmRegion],
    });

    const scope = await service.resolve('64b64b64b64b64b64b64b631');

    expect(scope.departmentIds).toEqual(
      expect.arrayContaining([ids.hcmRegion, ids.hcmStore1, ids.hcmStore2]),
    );
    expect(scope.departmentIds).not.toContain(ids.hanoiRegion);
    expect(scope.departmentIds).not.toContain(ids.hanoiStore);
  });

  it('given a manager with a separate functional department, when employee scope is built, then work-unit descendants determine visibility', async () => {
    const service = createService({
      roleKey: 'MANAGER',
      employeeId: ids.manager,
      homeDepartmentId: '64b64b64b64b64b64b64b699',
      homeWorkUnitId: ids.hcmRegion,
      managedRootIds: [ids.hcmRegion],
    });

    await expect(
      service.employeeFilter('64b64b64b64b64b64b64b631'),
    ).resolves.toEqual({
      $or: [
        { workUnitId: { $in: [ids.hcmRegion, ids.hcmStore1, ids.hcmStore2] } },
        {
          workUnitId: { $exists: false },
          departmentId: { $in: [ids.hcmRegion, ids.hcmStore1, ids.hcmStore2] },
        },
      ],
    });
  });

  it('given an employee who manages no unit, when employee scope is requested, then only that employee is returned', async () => {
    const service = createService({
      roleKey: 'EMPLOYEE',
      employeeId: ids.employee,
      managedRootIds: [],
    });

    await expect(
      service.employeeFilter('64b64b64b64b64b64b64b632'),
    ).resolves.toEqual({ _id: ids.employee });
  });

  it('given a custom role with department-wide permission, when scope is resolved, then every organization unit is available', async () => {
    const service = createService({ roleKey: 'CUSTOM', employeeId: ids.manager, permissionKeys: ['DEPARTMENT.VIEW_ALL'] });

    const scope = await service.resolve('64b64b64b64b64b64b64b633');

    expect(scope.fullAccess).toBe(true);
    expect(scope.departmentIds).toEqual(
      expect.arrayContaining([ids.hcmRegion, ids.hanoiRegion]),
    );
  });

  it('given a CEO role without scope permission, when scope is resolved, then role name alone does not grant full access', async () => {
    const service = createService({ roleKey: 'CEO', employeeId: ids.manager });
    expect((await service.resolve('64b64b64b64b64b64b64b633')).fullAccess).toBe(false);
  });

  it('given employee-wide permission, when checking other domains, then only employee scope is unrestricted', async () => {
    const service = createService({ roleKey: 'CUSTOM', employeeId: ids.employee, permissionKeys: ['EMPLOYEE.VIEW_ALL'] });
    const userId = '64b64b64b64b64b64b64b633';
    expect((await service.resolve(userId, 'employee')).fullAccess).toBe(true);
    expect((await service.resolve(userId, 'department')).fullAccess).toBe(false);
    expect((await service.resolve(userId, 'request')).fullAccess).toBe(false);
  });

  it('given a functional department manager, when employee scope is built, then employees in that department are visible regardless of HQ workUnitId', async () => {
    const purchasingDeptId = '64b64b64b64b64b64b64b677';
    const hqCompanyId = '64b64b64b64b64b64b64b688';
    const users = {
      findById: vi.fn().mockReturnValue(
        query({
          employeeId: ids.manager,
          roleIds: ['64b64b64b64b64b64b64b620'],
        }),
      ),
    };
    const roles = {
      find: vi.fn().mockReturnValue(query([{ key: 'PURCHASE_APPROVER' }])),
    };
    const employees = {
      findById: vi.fn().mockReturnValue(
        query({
          _id: ids.manager,
          departmentId: purchasingDeptId,
          workUnitId: hqCompanyId,
        }),
      ),
    };
    const departments = {
      find: vi.fn().mockImplementation((filter?: Record<string, unknown>) => {
        if (filter && 'managerEmployeeId' in filter) {
          return query([{ _id: purchasingDeptId, unitType: 'DEPARTMENT' }]);
        }
        return query([]);
      }),
    };
    const service = new OrganizationScopeService(
      users as never,
      roles as never,
      employees as never,
      departments as never,
    );

    await expect(
      service.employeeFilter('64b64b64b64b64b64b64b634'),
    ).resolves.toEqual({
      $or: [{ departmentId: { $in: [purchasingDeptId] } }],
    });
    await expect(
      service.managedRequestFilter('64b64b64b64b64b64b64b634'),
    ).resolves.toEqual({
      $or: [{ 'requesterSnapshot.departmentId': { $in: [purchasingDeptId] } }],
    });
  });

  it('given a manager with direct reports via employees.managerId but no departments.managerEmployeeId, when scope is resolved, then direct reports and their requests are included', async () => {
    const directReportId = '64b64b64b64b64b64b64b690';
    const users = {
      findById: vi.fn().mockReturnValue(
        query({
          employeeId: ids.manager,
          roleIds: ['64b64b64b64b64b64b64b620'],
        }),
      ),
    };
    const roles = {
      find: vi.fn().mockReturnValue(query([{ key: 'MANAGER' }])),
    };
    const employees = {
      findById: vi.fn().mockReturnValue(
        query({
          _id: ids.manager,
          departmentId: ids.hcmStore1,
        }),
      ),
      find: vi.fn().mockReturnValue(query([{ _id: directReportId }])),
    };
    const departments = {
      find: vi.fn().mockReturnValue(query([])),
    };
    const service = new OrganizationScopeService(
      users as never,
      roles as never,
      employees as never,
      departments as never,
    );

    const scope = await service.resolve('64b64b64b64b64b64b64b635');
    expect(scope.directReportEmployeeIds).toEqual([directReportId]);
    await expect(
      service.employeeFilter('64b64b64b64b64b64b64b635'),
    ).resolves.toEqual({
      $or: [{ _id: { $in: [ids.manager, directReportId] } }],
    });
    await expect(
      service.managedRequestFilter('64b64b64b64b64b64b64b635'),
    ).resolves.toEqual({
      $or: [{ requesterEmployeeId: { $in: [directReportId] } }],
    });
    await expect(
      service.canAccessEmployee('64b64b64b64b64b64b64b635', directReportId),
    ).resolves.toBe(true);
  });

  it('given a functional department manager, when canAccessRequest checks a subordinate request with HQ workUnitId, then access is granted via departmentId', async () => {
    const purchasingDeptId = '64b64b64b64b64b64b64b677';
    const hqCompanyId = '64b64b64b64b64b64b64b688';
    const users = {
      findById: vi.fn().mockReturnValue(
        query({
          employeeId: ids.manager,
          roleIds: ['64b64b64b64b64b64b64b620'],
        }),
      ),
    };
    const roles = {
      find: vi.fn().mockReturnValue(query([{ key: 'MANAGER' }])),
    };
    const employees = {
      findById: vi.fn().mockReturnValue(
        query({
          _id: ids.manager,
          departmentId: purchasingDeptId,
          workUnitId: hqCompanyId,
        }),
      ),
      find: vi.fn().mockReturnValue(query([])),
    };
    const departments = {
      find: vi.fn().mockImplementation((filter?: Record<string, unknown>) => {
        if (filter && 'managerEmployeeId' in filter) {
          return query([{ _id: purchasingDeptId, unitType: 'DEPARTMENT' }]);
        }
        return query([]);
      }),
    };
    const service = new OrganizationScopeService(
      users as never,
      roles as never,
      employees as never,
      departments as never,
    );

    await expect(
      service.canAccessRequest('64b64b64b64b64b64b64b636', {
        requesterEmployeeId: ids.employee,
        requesterSnapshot: {
          departmentId: purchasingDeptId,
          workUnitId: hqCompanyId,
        },
      }),
    ).resolves.toBe(true);
    await expect(
      service.canAccessRequest('64b64b64b64b64b64b64b636', {
        requesterEmployeeId: ids.employee,
        requesterSnapshot: {
          departmentId: ids.hanoiStore,
          workUnitId: ids.hanoiStore,
        },
      }),
    ).resolves.toBe(false);
  });

  it('given a non-executive role with REQUESTS.VIEW_ALL, when scope and employeeFilter resolve, then fullAccess stays false and employee visibility stays self-only', async () => {
    const users = {
      findById: vi.fn().mockReturnValue(
        query({
          employeeId: ids.employee,
          roleIds: ['64b64b64b64b64b64b64b620'],
        }),
      ),
    };
    const roles = {
      find: vi.fn().mockReturnValue(
        query([{ key: 'ACCOUNTANT', permissionKeys: ['APPROVALS.HANDLE', 'REQUESTS.VIEW_ALL'] }]),
      ),
    };
    const employees = {
      findById: vi.fn().mockReturnValue(
        query({
          _id: ids.employee,
          departmentId: ids.hcmStore1,
        }),
      ),
      find: vi.fn().mockReturnValue(query([])),
    };
    const departments = {
      find: vi.fn().mockReturnValue(query([])),
    };
    const service = new OrganizationScopeService(
      users as never,
      roles as never,
      employees as never,
      departments as never,
    );

    const scope = await service.resolve('64b64b64b64b64b64b64b637');
    expect(scope.fullAccess).toBe(false);
    await expect(service.employeeFilter('64b64b64b64b64b64b64b637')).resolves.toEqual({
      _id: ids.employee,
    });
  });

  it('given a unit manager belonging to a different department without direct reports, when employeeFilter resolves, then self employeeId is also included', async () => {
    const otherDeptId = '64b64b64b64b64b64b64b698';
    const service = createService({
      roleKey: 'MANAGER',
      employeeId: ids.manager,
      homeDepartmentId: otherDeptId,
      homeWorkUnitId: otherDeptId,
      managedRootIds: [ids.hcmStore1],
    });

    await expect(service.employeeFilter('64b64b64b64b64b64b64b638')).resolves.toEqual({
      $or: [
        { workUnitId: { $in: [ids.hcmStore1] } },
        { workUnitId: { $exists: false }, departmentId: { $in: [ids.hcmStore1] } },
        { _id: ids.manager },
      ],
    });
  });
});
