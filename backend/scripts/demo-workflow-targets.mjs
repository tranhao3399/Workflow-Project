export async function accountingNotificationTarget(db) {
  const department = await db.collection('departments').findOne({ code: 'ACCOUNTING_FINANCE', isActive: true });
  if (!department) throw new Error('Missing active demo department ACCOUNTING_FINANCE.');

  const positions = await db.collection('positions')
    .find({ code: { $in: ['CHIEF_ACCOUNTANT', 'PAYMENT_ACCOUNTANT'] }, isActive: true }).toArray();
  const assignments = await db.collection('department_positions')
    .find({ departmentId: department._id, positionId: { $in: positions.map(({ _id }) => _id) } }).toArray();
  if (!assignments.length) throw new Error('Assign an active accounting position to ACCOUNTING_FINANCE before seeding demo workflows.');

  return `assigneeRuleType="POSITION_IN_DEPARTMENT" departmentId="${department._id}" positionIds="${assignments.map(({ positionId }) => positionId).join(',')}"`;
}

// Resolve the job titles of the existing demo approvers when generating sample BPMN.
export async function demoApprovalTarget(db, roleKeys) {
  const roles = await db.collection('roles')
    .find({ key: { $in: roleKeys }, isActive: true, permissionKeys: 'APPROVALS.HANDLE' }).toArray();
  const users = await db.collection('users')
    .find({ roleIds: { $in: roles.map(({ _id }) => _id) }, isActive: true, employeeId: { $ne: null } })
    .project({ employeeId: 1 }).toArray();
  const positionIds = await db.collection('employees')
    .distinct('positionId', { _id: { $in: users.map(({ employeeId }) => employeeId) }, isActive: true });
  const positions = await db.collection('positions').find({ _id: { $in: positionIds }, isActive: true }).toArray();
  if (!positions.length) throw new Error(`Missing active demo approvers with a job title for ${roleKeys.join(', ')}.`);
  return `assigneeRuleType="POSITION" positionIds="${positions.map(({ _id }) => _id).join(',')}"`;
}
