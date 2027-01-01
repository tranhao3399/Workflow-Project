import { ConflictException, NotFoundException } from '@nestjs/common';
import { DefinitionActivityQueryDto } from '../audit-logs/dto/definition-activity-query.dto.js';
import { Types } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { WorkflowDefinitionsService } from './workflow-definitions.service.js';

function query<T>(value: T) {
  const chain = {
    select: vi.fn(),
    sort: vi.fn(),
    lean: vi.fn(),
    exec: vi.fn().mockResolvedValue(value),
  };
  chain.select.mockReturnValue(chain);
  chain.sort.mockReturnValue(chain);
  chain.lean.mockReturnValue(chain);
  return chain;
}

function createService() {
  const workflows = {
    find: vi.fn(),
    findById: vi.fn(),
    findOneAndUpdate: vi.fn(),
    updateOne: vi.fn(),
    exists: vi.fn(),
    create: vi.fn(),
  };
  const forms = {
    findById: vi.fn(),
    find: vi.fn(),
  };
  const bpmnCompiler = {
    compile: vi.fn(),
    hasLayoutChange: vi.fn().mockReturnValue(false),
    compileOrThrow: vi.fn().mockReturnValue({
      startStepKey: 'APPROVAL_1',
      steps: [{ stepKey: 'END_APPROVED', name: 'Đã duyệt', type: 'END', endResult: 'APPROVED' }],
    }),
  };
  const service = new WorkflowDefinitionsService(
    workflows as never,
    forms as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
    bpmnCompiler as never,
    { record: vi.fn() } as never,
  );
  return { service, workflows, forms, bpmnCompiler };
}

describe('WorkflowDefinitionsService', () => {
  it('given a missing workflow, when reading its change history, then return not found', async () => {
    const { service, workflows } = createService();
    workflows.exists.mockResolvedValue(null);
    await expect(service.activity(new Types.ObjectId().toString(), new DefinitionActivityQueryDto())).rejects.toBeInstanceOf(NotFoundException);
  });

  it('given an archived workflow code for the same form code, when creating a workflow for form v2, then it reuses the code with version 2', async () => {
    const { service, workflows, forms } = createService();
    const actorId = new Types.ObjectId().toString();
    const formV1Id = new Types.ObjectId();
    const formV2Id = new Types.ObjectId();
    const wfV1Id = new Types.ObjectId();
    const wfV2Id = new Types.ObjectId();

    forms.findById.mockReturnValue(query({
      _id: formV2Id,
      code: 'DE_XUAT_MUA_SAM',
      name: 'Đề xuất mua sắm thiết bị',
      version: 2,
      status: 'PUBLISHED',
      fields: [],
    }));
    workflows.find.mockReturnValue(query([
      { _id: wfV1Id, version: 1, status: 'ARCHIVED', formDefinitionId: formV1Id },
    ]));
    forms.find.mockReturnValue(query([{ _id: formV1Id, code: 'DE_XUAT_MUA_SAM' }]));
    workflows.exists.mockResolvedValue(null);
    workflows.create.mockImplementation(async (doc: Record<string, unknown>) => ({
      _id: wfV2Id,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...doc,
    }));

    const result = await service.create({ user: { id: actorId } } as never, {
      code: 'WF_DE_XUAT_MUA_SAM',
      name: 'Quy trình duyệt đề xuất mua sắm thiết bị',
      formDefinitionId: formV2Id.toString(),
      bpmnXml: '<bpmn:definitions />',
    });

    expect(workflows.create).toHaveBeenCalledWith(expect.objectContaining({
      code: 'WF_DE_XUAT_MUA_SAM',
      version: 2,
      previousVersionId: wfV1Id,
    }));
    expect(result).toMatchObject({
      code: 'WF_DE_XUAT_MUA_SAM',
      version: 2,
      previousVersionId: wfV1Id.toString(),
    });
  });

  it('given an existing workflow code linked to a different form code, when creating a workflow, then creation is rejected', async () => {
    const { service, workflows, forms } = createService();
    const otherFormId = new Types.ObjectId();
    const targetFormId = new Types.ObjectId();

    forms.findById.mockReturnValue(query({
      _id: targetFormId,
      code: 'DE_XUAT_MUA_SAM',
      name: 'Đề xuất mua sắm thiết bị',
      version: 1,
      status: 'DRAFT',
      fields: [],
    }));
    workflows.find.mockReturnValue(query([
      { _id: new Types.ObjectId(), version: 1, status: 'PUBLISHED', formDefinitionId: otherFormId },
    ]));
    forms.find.mockReturnValue(query([{ _id: otherFormId, code: 'DON_XIN_NGHI_PHEP' }]));

    await expect(service.create({ user: { id: new Types.ObjectId().toString() } } as never, {
      code: 'WF_DON_XIN_NGHI_PHEP',
      name: 'Quy trình khác',
      formDefinitionId: targetFormId.toString(),
      bpmnXml: '<bpmn:definitions />',
    })).rejects.toBeInstanceOf(ConflictException);
    expect(workflows.create).not.toHaveBeenCalled();
  });

  it('given a DRAFT workflow whose persisted steps differ from freshly compiled BPMN steps, when validate is called, then it re-syncs the DRAFT steps instead of blocking publish', async () => {
    const { service, workflows, forms, bpmnCompiler } = createService();
    const id = new Types.ObjectId();
    const formId = new Types.ObjectId();
    const compiled = {
      startStepKey: 'APPROVAL_1',
      steps: [{ stepKey: 'APPROVAL_1', name: 'Duyệt', type: 'APPROVAL', allowRevision: true }],
    };

    workflows.findById.mockReturnValue(query({
      _id: id,
      formDefinitionId: formId,
      status: 'DRAFT',
      bpmnXml: '<bpmn:definitions />',
      startStepKey: 'APPROVAL_1',
      steps: [{ stepKey: 'APPROVAL_1', name: 'Duyệt', type: 'APPROVAL' }],
    }));
    forms.findById.mockReturnValue(query({ _id: formId, fields: [] }));
    bpmnCompiler.compile.mockReturnValue({ valid: true, errors: [], compiled });
    workflows.updateOne.mockReturnValue(query({ modifiedCount: 1 }));

    const result = await service.validate(id.toString());

    expect(result.valid).toBe(true);
    expect(workflows.updateOne).toHaveBeenCalledWith(
      { _id: id, status: 'DRAFT' },
      { $set: { startStepKey: compiled.startStepKey, steps: compiled.steps } },
    );
  });

  it('given approval vs notification assignees, when referenceData and step validation run, then only APPROVAL steps filter and require APPROVALS.HANDLE while ACTION SEND_NOTIFICATION allows all active users and roles', async () => {
    const managerRoleId = new Types.ObjectId();
    const employeeRoleId = new Types.ObjectId();
    const managerUserId = new Types.ObjectId();
    const employeeUserId = new Types.ObjectId();
    const managerEmployeeId = new Types.ObjectId();

    const roles = {
      find: vi.fn().mockImplementation((filter: { permissionKeys?: string; _id?: unknown }) => {
        if (filter.permissionKeys === 'APPROVALS.HANDLE') {
          return query([{ _id: managerRoleId }]);
        }
        return query([
          { _id: managerRoleId, key: 'MANAGER', name: 'Quản lý' },
          { _id: employeeRoleId, key: 'EMPLOYEE', name: 'Nhân viên' },
        ]);
      }),
    };
    const users = {
      find: vi.fn().mockImplementation((filter: { roleIds?: unknown; _id?: unknown }) => {
        if (filter.roleIds) {
          return query([{ _id: managerUserId, employeeId: managerEmployeeId }]);
        }
        return query([
          { _id: managerUserId, email: 'manager@nexasport.vn', displayName: 'Quản lý A', roleIds: [managerRoleId], employeeId: managerEmployeeId },
          { _id: employeeUserId, email: 'staff@nexasport.vn', displayName: 'Nhân viên B', roleIds: [employeeRoleId] },
        ]);
      }),
    };
    const service = new WorkflowDefinitionsService(
      { find: vi.fn(), findById: vi.fn() } as never,
      { findById: vi.fn() } as never,
      {} as never,
      roles as never,
      { find: vi.fn().mockReturnValue(query([])) } as never,
      users as never,
      { find: vi.fn().mockReturnValue(query([])) } as never,
      { find: vi.fn().mockReturnValue(query([{ _id: managerEmployeeId, fullName: 'Quản lý A', employeeCode: 'NV-001' }])) } as never,
      { compile: vi.fn(), compileOrThrow: vi.fn() } as never,
      { record: vi.fn() } as never,
    );

    const refs = await service.referenceData();
    expect(refs.roles).toHaveLength(2);
    expect(refs.users).toHaveLength(2);
    expect(refs.approverRoles.map((item) => item.id)).toEqual([managerRoleId.toString()]);
    expect(refs.approverUsers.map((item) => item.id)).toEqual([managerUserId.toString()]);

    // SEND_NOTIFICATION with employee role/user is allowed
    await expect(service.assertApprovalStepAssigneesAuthorized([
      {
        stepKey: 'ACTION_CC',
        name: 'Thông báo nhân viên',
        type: 'ACTION',
        actionConfig: {
          actionType: 'SEND_NOTIFICATION',
          assigneeRule: { type: 'ROLE', roleIds: [employeeRoleId], includeInactive: false },
        },
      } as never,
    ])).resolves.toBeUndefined();

    // APPROVAL with employee role lacking APPROVALS.HANDLE is rejected
    await expect(service.assertApprovalStepAssigneesAuthorized([
      {
        stepKey: 'APPROVAL_1',
        name: 'Duyệt không hợp lệ',
        type: 'APPROVAL',
        assigneeRule: { type: 'ROLE', roleIds: [employeeRoleId], includeInactive: false },
      } as never,
    ])).rejects.toMatchObject({
      response: { code: 'APPROVER_ROLE_MISSING_PERMISSION' },
    });

    // APPROVAL with employee user lacking APPROVALS.HANDLE is rejected
    await expect(service.assertApprovalStepAssigneesAuthorized([
      {
        stepKey: 'APPROVAL_2',
        name: 'Người duyệt không hợp lệ',
        type: 'APPROVAL',
        assigneeRule: { type: 'SPECIFIC_USER', userIds: [employeeUserId], includeInactive: false },
      } as never,
    ])).rejects.toMatchObject({
      response: { code: 'APPROVER_USER_MISSING_PERMISSION' },
    });
  });

  it('given a version 1 DRAFT workflow, when updating code and formDefinitionId, then it updates both and recompiles against the target form', async () => {
    const { service, workflows, forms } = createService();
    const actorId = new Types.ObjectId();
    const wfId = new Types.ObjectId();
    const oldFormId = new Types.ObjectId();
    const newFormId = new Types.ObjectId();

    const storedDraft = {
      _id: wfId,
      code: 'WF_OLD',
      version: 1,
      name: 'Quy trình cũ',
      formDefinitionId: oldFormId,
      status: 'DRAFT',
      bpmnXml: '<bpmn:definitions />',
      startStepKey: 'END_APPROVED',
      steps: [],
      createdBy: actorId,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    workflows.findById.mockReturnValue({ exec: vi.fn().mockResolvedValue(storedDraft) });
    workflows.exists.mockResolvedValue(null);
    forms.findById.mockReturnValue(query({
      _id: newFormId,
      code: 'FORM_NEW',
      name: 'Biểu mẫu mới',
      version: 1,
      status: 'DRAFT',
      fields: [],
    }));
    forms.find.mockReturnValue(query([
      { _id: newFormId, code: 'FORM_NEW', name: 'Biểu mẫu mới', version: 1, status: 'DRAFT' },
    ]));
    workflows.findOneAndUpdate.mockReturnValue({
      exec: vi.fn().mockResolvedValue({
        ...storedDraft,
        code: 'WF_NEW',
        formDefinitionId: newFormId,
        __v: 1,
      }),
    });

    const result = await service.update({ user: { id: actorId.toString() } } as never, wfId.toString(), {
      expectedRevision: 0,
      code: 'wf_new',
      formDefinitionId: newFormId.toString(),
    });

    expect(workflows.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: wfId, status: 'DRAFT', __v: 0 },
      {
        $set: expect.objectContaining({
          code: 'WF_NEW',
          formDefinitionId: newFormId,
        }),
        $inc: { __v: 1 },
      },
      { returnDocument: 'after', runValidators: true },
    );
    expect(result).toMatchObject({
      code: 'WF_NEW',
      formDefinitionId: newFormId.toString(),
    });
  });

  it('given a version 2 DRAFT workflow, when trying to change code or formDefinitionId, then ConflictException is thrown', async () => {
    const { service, workflows } = createService();
    const wfId = new Types.ObjectId();
    workflows.findById.mockReturnValue({
      exec: vi.fn().mockResolvedValue({
        _id: wfId,
        code: 'WF_LOCKED',
        version: 2,
        previousVersionId: new Types.ObjectId(),
        formDefinitionId: new Types.ObjectId(),
        status: 'DRAFT',
      }),
    });

    await expect(service.update({ user: { id: new Types.ObjectId().toString() } } as never, wfId.toString(), {
      expectedRevision: 0,
      code: 'WF_OTHER',
    })).rejects.toBeInstanceOf(ConflictException);

    await expect(service.update({ user: { id: new Types.ObjectId().toString() } } as never, wfId.toString(), {
      expectedRevision: 0,
      formDefinitionId: new Types.ObjectId().toString(),
    })).rejects.toBeInstanceOf(ConflictException);
  });

  it('given excludeArchived=true without explicit status, when workflows are listed, then excludes ARCHIVED workflows unless status is specified', async () => {
    const { service, workflows } = createService();
    const listChain = {
      select: vi.fn(),
      sort: vi.fn(),
      skip: vi.fn(),
      limit: vi.fn(),
      lean: vi.fn(),
      exec: vi.fn().mockResolvedValue([]),
    };
    listChain.select.mockReturnValue(listChain);
    listChain.sort.mockReturnValue(listChain);
    listChain.skip.mockReturnValue(listChain);
    listChain.limit.mockReturnValue(listChain);
    listChain.lean.mockReturnValue(listChain);
    workflows.find.mockReturnValue(listChain);
    (workflows as Record<string, unknown>).countDocuments = vi.fn().mockReturnValue({
      exec: vi.fn().mockResolvedValue(0),
    });

    await service.findAll({
      excludeArchived: 'true',
      page: 1,
      limit: 10,
      sortBy: 'updatedAt',
      sortOrder: 'desc',
    } as never);
    expect(workflows.find).toHaveBeenCalledWith({ status: { $ne: 'ARCHIVED' } });

    await service.findAll({
      status: 'ARCHIVED',
      excludeArchived: 'true',
      page: 1,
      limit: 10,
      sortBy: 'updatedAt',
      sortOrder: 'desc',
    } as never);
    expect(workflows.find).toHaveBeenCalledWith({ status: 'ARCHIVED' });
  });
});
