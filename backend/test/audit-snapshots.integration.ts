import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createConnection, Types, type Connection } from 'mongoose';
import { AuditLogService } from '../src/audit-logs/audit-log.service.js';
import { AuditReferenceService } from '../src/audit-logs/audit-reference.service.js';
import { AuditLog, AuditLogSchema } from '../src/audit-logs/schemas/audit-log.schema.js';
import { AuditOutcome } from '../src/audit-logs/enums/audit-outcome.enum.js';
import type { RequestWithContext } from '../src/common/http/request-context.interface.js';

const dbName = `workflow_audit_snapshots_${process.pid}_${Date.now()}_test`;
const context = { method: 'PATCH', originalUrl: '/api/employees/test', headers: {}, requestId: 'snapshot-test' } as RequestWithContext;

describe('immutable audit identity snapshots', () => {
  let connection: Connection;
  let service: AuditLogService;
  beforeAll(async () => {
    connection = await createConnection(process.env.MONGODB_TEST_URI ?? 'mongodb://127.0.0.1:27017/?replicaSet=rs0', {
      dbName, serverSelectionTimeoutMS: 5000,
    }).asPromise();
    service = new AuditLogService(connection.model<AuditLog>('AuditLog', AuditLogSchema), undefined, new AuditReferenceService(connection));
  });
  afterAll(async () => {
    if (connection) {
      if (connection.name === dbName && dbName.endsWith('_test')) await connection.dropDatabase();
      await connection.close();
    }
  });

  it('records names and codes once, preserves IDs, and retains snapshots after references are renamed or deleted', async () => {
    const departmentId = new Types.ObjectId();
    const employeeId = new Types.ObjectId();
    const positionId = new Types.ObjectId();
    const roleId = new Types.ObjectId();
    const groupId = new Types.ObjectId();
    const userId = new Types.ObjectId();
    await connection.collection('departments').insertOne({ _id: departmentId, code: 'IT', name: 'Information Technology' });
    await connection.collection('employees').insertOne({ _id: employeeId, employeeCode: 'NV-001', fullName: 'Manager', citizenId: '123456789012' });
    await connection.collection('positions').insertOne({ _id: positionId, code: 'LEAD', name: 'Team Lead' });
    await connection.collection('roles').insertOne({ _id: roleId, key: 'CUSTOM', name: 'Custom role' });
    await connection.collection('form_groups').insertOne({ _id: groupId, code: 'HR', name: 'Human Resources' });
    await connection.collection('users').insertOne({ _id: userId, employeeId, email: 'manager@example.test', passwordHash: 'do-not-log' });
    await service.record(context, {
      action: 'EMPLOYEE.UPDATED', outcome: AuditOutcome.SUCCESS,
      resource: { type: 'EMPLOYEE', id: employeeId.toString(), code: 'NV-001', name: 'Employee' },
      changes: { before: { departmentId: null, managerId: null, positionId: null, roleIds: [] }, after: {
        departmentId, managerId: employeeId, positionId, roleIds: [roleId], groupId, userId,
        citizenId: '123456789012', passwordHash: 'do-not-log',
      } },
    });
    const model = connection.model<AuditLog>('AuditLog');
    const original = await model.findOne({ requestId: context.requestId }).lean().orFail().exec();
    expect(original.changes?.after?.departmentId).toBe(departmentId.toString());
    expect(original.changes!.references!.after!.departmentId).toEqual({ id: departmentId.toString(), type: 'departments', code: 'IT', name: 'Information Technology' });
    expect((original.changes!.references!.after!.managerId as { code?: string }).code).toBe('NV-001');
    expect((original.changes!.references!.after!.positionId as { code?: string }).code).toBe('LEAD');
    expect((original.changes!.references!.after!.roleIds as unknown[])[0]).toMatchObject({ code: 'CUSTOM', name: 'Custom role' });
    expect((original.changes!.references!.after!.groupId as { code?: string }).code).toBe('HR');
    expect(original.changes!.references!.after!.userId).toMatchObject({ code: 'NV-001', name: 'Manager' });
    expect(JSON.stringify(original)).not.toContain('123456789012');
    expect(JSON.stringify(original)).not.toContain('do-not-log');
    await connection.collection('departments').updateOne({ _id: departmentId }, { $set: { name: 'Renamed' } });
    await connection.collection('employees').deleteOne({ _id: employeeId });
    expect(await model.findById(original._id).lean().exec()).toEqual(original);
  });

  it('uses the transaction session for reference snapshots and rolls the audit back with the mutation', async () => {
    const departmentId = new Types.ObjectId();
    await expect(connection.transaction(async (session) => {
      await connection.collection('departments').insertOne({ _id: departmentId, code: 'TX', name: 'Uncommitted department' }, { session });
      await service.record(Object.assign(Object.create(context) as RequestWithContext, { requestId: 'rollback-test' }), {
        action: 'EMPLOYEE.UPDATED', outcome: AuditOutcome.SUCCESS, resource: { type: 'EMPLOYEE' },
        changes: { before: { departmentId: null }, after: { departmentId } },
      }, session);
      const log = await connection.model<AuditLog>('AuditLog').findOne({ requestId: 'rollback-test' }).session(session).lean().orFail().exec();
      expect((log.changes!.references!.after!.departmentId as { name?: string }).name).toBe('Uncommitted department');
      throw new Error('rollback');
    })).rejects.toThrow('rollback');
    expect(await connection.model<AuditLog>('AuditLog').countDocuments({ requestId: 'rollback-test' })).toBe(0);
  });

  it('captures nested workflow references and configuration before/after without raw XML or credentials', async () => {
    const role = await connection.collection('roles').findOne({ key: 'CUSTOM' });
    await service.record(Object.assign(Object.create(context) as RequestWithContext, { requestId: 'nested-test' }), {
      action: 'WORKFLOW.UPDATED', outcome: AuditOutcome.SUCCESS, resource: { type: 'WORKFLOW_DEFINITION' },
      changes: { before: { steps: [{ name: 'Old step' }], description: 'Old description' }, after: {
        description: '', steps: [{ name: 'New step', assigneeRule: { roleIds: [role!._id] }, apiKey: 'do-not-log' }],
        bpmnXml: '<secret/>',
      } },
    });
    const log = await connection.model<AuditLog>('AuditLog').findOne({ requestId: 'nested-test' }).lean().orFail().exec();
    expect(log.changes?.before?.description).toBe('Old description');
    expect(log.changes?.after?.description).toBe('');
    expect((log.changes!.references!.after!['steps.0.assigneeRule.roleIds'] as { name?: string }[])[0].name).toBe('Custom role');
    expect(JSON.stringify(log)).not.toMatch(/do-not-log|<secret/);
  });
});
