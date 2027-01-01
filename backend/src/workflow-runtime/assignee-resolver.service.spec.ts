import { Types } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { OrganizationUnitType } from '../departments/enums/organization-unit-type.enum.js';
import { AssigneeResolverService } from './assignee-resolver.service.js';
import type { RuntimeAssigneeRule } from './workflow-runtime.types.js';

function query<T>(value: T) {
  const chain = {
    select: vi.fn(),
    session: vi.fn(),
    exec: vi.fn().mockResolvedValue(value),
  };
  chain.select.mockReturnValue(chain);
  chain.session.mockReturnValue(chain);
  return chain;
}

type RuleResolver = {
  resolveRuleUsers(
    request: unknown,
    rule: RuntimeAssigneeRule,
    session: unknown,
  ): Promise<Array<{ _id: Types.ObjectId }>>;
};

describe('AssigneeResolverService organization hierarchy rules', () => {
  it('given a requester in a store, when the parent-work-unit-manager rule is resolved, then the region manager account is selected', async () => {
    const storeId = new Types.ObjectId();
    const functionalDepartmentId = new Types.ObjectId();
    const regionId = new Types.ObjectId();
    const managerEmployeeId = new Types.ObjectId();
    const managerUser = {
      _id: new Types.ObjectId(),
      employeeId: managerEmployeeId,
      isActive: true,
    };
    const departments = {
      findOne: vi
        .fn()
        .mockImplementation((filter: { _id: Types.ObjectId }) =>
          query(
            filter._id.equals(storeId)
              ? { _id: storeId, parentId: regionId }
              : {
                  _id: regionId,
                  managerEmployeeId,
                  unitType: OrganizationUnitType.REGION,
                },
          ),
        ),
    };
    const employees = {
      find: vi
        .fn()
        .mockReturnValue(query([{ _id: managerEmployeeId, isActive: true }])),
    };
    const users = { find: vi.fn().mockReturnValue(query([managerUser])) };
    const service = new AssigneeResolverService(
      withUserLock(users as never) as never,
      employees as never,
      {} as never,
      departments as never,
      {} as never,
      {} as never,
    );

    const resolved = await (
      service as unknown as RuleResolver
    ).resolveRuleUsers(
      {
        requesterSnapshot: {
          departmentId: functionalDepartmentId,
          workUnitId: storeId,
        },
      },
      { type: 'REQUESTER_PARENT_WORK_UNIT_MANAGER', includeInactive: false },
      {},
    );

    expect(resolved).toEqual([managerUser]);
  });

  it('given a requester assigned to a store and a functional department, when the work-unit-manager rule is resolved, then the store manager account is selected', async () => {
    const storeId = new Types.ObjectId();
    const functionalDepartmentId = new Types.ObjectId();
    const storeManagerEmployeeId = new Types.ObjectId();
    const storeManagerUser = {
      _id: new Types.ObjectId(),
      employeeId: storeManagerEmployeeId,
      isActive: true,
    };
    const departments = {
      findOne: vi.fn().mockReturnValue(
        query({ _id: storeId, managerEmployeeId: storeManagerEmployeeId }),
      ),
    };
    const employees = {
      find: vi.fn().mockReturnValue(
        query([{ _id: storeManagerEmployeeId, isActive: true }]),
      ),
    };
    const users = { find: vi.fn().mockReturnValue(query([storeManagerUser])) };
    const service = new AssigneeResolverService(
      withUserLock(users as never) as never,
      employees as never,
      {} as never,
      departments as never,
      {} as never,
      {} as never,
    );

    const resolved = await (
      service as unknown as RuleResolver
    ).resolveRuleUsers(
      {
        requesterSnapshot: {
          departmentId: functionalDepartmentId,
          workUnitId: storeId,
        },
      },
      { type: 'REQUESTER_WORK_UNIT_MANAGER', includeInactive: false },
      {},
    );

    expect(resolved).toEqual([storeManagerUser]);
    expect(departments.findOne).toHaveBeenCalledWith({
      _id: storeId,
      isActive: true,
    });
  });

  it('given a requester assigned to a store and a functional department, when the functional-department-manager rule is resolved, then the department manager account is selected', async () => {
    const storeId = new Types.ObjectId();
    const functionalDepartmentId = new Types.ObjectId();
    const departmentManagerEmployeeId = new Types.ObjectId();
    const departmentManagerUser = {
      _id: new Types.ObjectId(),
      employeeId: departmentManagerEmployeeId,
      isActive: true,
    };
    const departments = {
      findOne: vi.fn().mockReturnValue(
        query({
          _id: functionalDepartmentId,
          managerEmployeeId: departmentManagerEmployeeId,
        }),
      ),
    };
    const employees = {
      find: vi.fn().mockReturnValue(
        query([{ _id: departmentManagerEmployeeId, isActive: true }]),
      ),
    };
    const users = {
      find: vi.fn().mockReturnValue(query([departmentManagerUser])),
    };
    const service = new AssigneeResolverService(
      withUserLock(users as never) as never,
      employees as never,
      {} as never,
      departments as never,
      {} as never,
      {} as never,
    );

    const resolved = await (
      service as unknown as RuleResolver
    ).resolveRuleUsers(
      {
        requesterSnapshot: {
          departmentId: functionalDepartmentId,
          workUnitId: storeId,
        },
      },
      {
        type: 'REQUESTER_FUNCTIONAL_DEPARTMENT_MANAGER',
        includeInactive: false,
      },
      {},
    );

    expect(resolved).toEqual([departmentManagerUser]);
    expect(departments.findOne).toHaveBeenCalledWith({
      _id: functionalDepartmentId,
      isActive: true,
    });
  });

  it('given a requester below a region, when the company-manager rule is resolved, then the company manager account is selected', async () => {
    const storeId = new Types.ObjectId();
    const functionalDepartmentId = new Types.ObjectId();
    const regionId = new Types.ObjectId();
    const companyId = new Types.ObjectId();
    const directorEmployeeId = new Types.ObjectId();
    const directorUser = {
      _id: new Types.ObjectId(),
      employeeId: directorEmployeeId,
      isActive: true,
    };
    const departments = {
      findOne: vi.fn().mockImplementation((filter: { _id: Types.ObjectId }) => {
        if (filter._id.equals(storeId))
          return query({
            _id: storeId,
            parentId: regionId,
            unitType: OrganizationUnitType.STORE,
          });
        if (filter._id.equals(regionId))
          return query({
            _id: regionId,
            parentId: companyId,
            unitType: OrganizationUnitType.REGION,
          });
        return query({
          _id: companyId,
          managerEmployeeId: directorEmployeeId,
          unitType: OrganizationUnitType.COMPANY,
        });
      }),
    };
    const employees = {
      find: vi
        .fn()
        .mockReturnValue(query([{ _id: directorEmployeeId, isActive: true }])),
    };
    const users = { find: vi.fn().mockReturnValue(query([directorUser])) };
    const service = new AssigneeResolverService(
      withUserLock(users as never) as never,
      employees as never,
      {} as never,
      departments as never,
      {} as never,
      {} as never,
    );

    const resolved = await (
      service as unknown as RuleResolver
    ).resolveRuleUsers(
      {
        requesterSnapshot: {
          departmentId: functionalDepartmentId,
          workUnitId: storeId,
        },
      },
      { type: 'COMPANY_MANAGER', includeInactive: false },
      {},
    );

    expect(resolved).toEqual([directorUser]);
  });

  it('given a requester without a functional department, when the functional-department-manager rule is resolved, then a specific business error is returned', async () => {
    const service = new AssigneeResolverService(
      withUserLock({} as never) as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(
      (service as unknown as RuleResolver).resolveRuleUsers(
        { requesterSnapshot: {} },
        {
          type: 'REQUESTER_FUNCTIONAL_DEPARTMENT_MANAGER',
          includeInactive: false,
        },
        {},
      ),
    ).rejects.toMatchObject({
      response: { code: 'REQUESTER_DEPARTMENT_REQUIRED' },
    });
  });

  it('given a cyclic organization hierarchy, when the company manager is resolved, then traversal stops and rejects corrupted data', async () => {
    const firstId = new Types.ObjectId();
    const secondId = new Types.ObjectId();
    const departments = {
      findOne: vi.fn().mockImplementation((filter: { _id: Types.ObjectId }) =>
        query({
          _id: filter._id,
          parentId: filter._id.equals(firstId) ? secondId : firstId,
          unitType: OrganizationUnitType.DEPARTMENT,
        }),
      ),
    };
    const service = new AssigneeResolverService(
      withUserLock({} as never) as never,
      {} as never,
      {} as never,
      departments as never,
      {} as never,
      {} as never,
    );

    await expect(
      (service as unknown as RuleResolver).resolveRuleUsers(
        { requesterSnapshot: { departmentId: firstId } },
        { type: 'COMPANY_MANAGER', includeInactive: false },
        {},
      ),
    ).rejects.toMatchObject({
      response: { code: 'INVALID_ORGANIZATION_HIERARCHY' },
    });
    expect(departments.findOne).toHaveBeenCalledTimes(2);
  });

  it.each(['ROLE', 'SPECIFIC_USER'] as const)('given a %s rule with linked, unlinked and inactive-employee accounts, when resolving, then only eligible linked users other than requester receive approval tasks', async (ruleType) => {
    const roleId = new Types.ObjectId();
    const deptId = new Types.ObjectId();
    const posId = new Types.ObjectId();
    const requesterUserId = new Types.ObjectId();
    const requesterEmployeeId = new Types.ObjectId();
    const accountantUser1Id = new Types.ObjectId();
    const accountantEmployee1Id = new Types.ObjectId();
    const accountantUser2Id = new Types.ObjectId();
    const accountantEmployee2Id = new Types.ObjectId();

    const roles = {
      find: vi.fn().mockReturnValue(query([{ _id: roleId }])),
      updateMany: vi.fn().mockReturnValue(query({ matchedCount: 1 })),
    };
    const users = {
      find: vi.fn().mockReturnValue(
        query([
          { _id: requesterUserId, employeeId: requesterEmployeeId, roleIds: [roleId], isActive: true },
          { _id: accountantUser1Id, employeeId: accountantEmployee1Id, roleIds: [roleId], isActive: true },
          { _id: accountantUser2Id, employeeId: accountantEmployee2Id, roleIds: [roleId], isActive: true },
          { _id: new Types.ObjectId(), roleIds: [roleId], isActive: true },
          { _id: new Types.ObjectId(), employeeId: new Types.ObjectId(), roleIds: [roleId], isActive: true },
        ]),
      ),
    };
    const employees = {
      find: vi.fn().mockReturnValue(
        query([
          { _id: requesterEmployeeId, fullName: 'Kế toán tạo phiếu', employeeCode: 'EMP0001', departmentId: deptId, positionId: posId, isActive: true },
          { _id: accountantEmployee1Id, fullName: 'Kế toán 1', employeeCode: 'EMP0002', departmentId: deptId, positionId: posId, isActive: true },
          { _id: accountantEmployee2Id, fullName: 'Kế toán 2', employeeCode: 'EMP0003', departmentId: deptId, positionId: posId, isActive: true },
        ]),
      ),
    };
    const departments = {
      find: vi.fn().mockReturnValue(query([{ _id: deptId, name: 'Kế toán' }])),
    };
    const positions = {
      find: vi.fn().mockReturnValue(query([{ _id: posId, name: 'Kế toán viên' }])),
    };

    const service = new AssigneeResolverService(
      withUserLock(users as never) as never,
      employees as never,
      roles as never,
      departments as never,
      positions as never,
      {} as never,
    );

    const resolved = await service.resolve(
      {
        requesterUserId,
        requesterSnapshot: { departmentId: deptId },
      } as never,
      { type: ruleType, roleIds: [roleId], userIds: [accountantUser1Id, accountantUser2Id], includeInactive: false },
      {} as never,
      { allowSelfApproval: false },
    );

    expect(resolved.map((item) => item.userId.toString())).toEqual(
      [accountantUser1Id.toString(), accountantUser2Id.toString()].sort(),
    );
  });

  it('given ROLE_IN_REQUESTER_DEPARTMENT with no eligible employee in requester department, when resolving, then throws NO_APPROVER_FOUND with clear department message', async () => {
    const roleId = new Types.ObjectId();
    const deptId = new Types.ObjectId();

    const roles = { find: vi.fn().mockReturnValue(query([{ _id: roleId }])) };
    const employees = { find: vi.fn().mockReturnValue(query([])) };
    const service = new AssigneeResolverService(
      withUserLock({} as never) as never,
      employees as never,
      roles as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await expect(
      service.resolve(
        {
          requesterUserId: new Types.ObjectId(),
          requesterSnapshot: { departmentId: deptId },
        } as never,
        { type: 'ROLE_IN_REQUESTER_DEPARTMENT', roleIds: [roleId], includeInactive: false },
        {} as never,
        { allowSelfApproval: false },
      ),
    ).rejects.toMatchObject({
      response: {
        code: 'NO_APPROVER_FOUND',
        message: 'Không tìm thấy người phê duyệt phù hợp trong phòng ban của người gửi cho vai trò đã chọn (đã loại trừ người tạo phiếu).',
      },
    });
  });
});

function withUserLock(users: object) {
  return { ...users, updateMany: vi.fn((filter: { _id: { $in: unknown[] } }) => query({ matchedCount: filter._id.$in.length })) };
}
