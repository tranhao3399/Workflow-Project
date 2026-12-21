import type { ClientSession, Model, Types } from 'mongoose';
import type { Role } from '../../roles/schemas/role.schema.js';
import { APPROVAL_HANDLE_PERMISSION } from '../../roles/permission-registry.js';
import type { User } from '../../users/schemas/user.schema.js';
import type { Employee } from '../../employees/schemas/employee.schema.js';

/** Returns IDs of active roles that have the approval handling permission. */
export async function findApproverEligibleRoleIds(
  roles: Model<Role>,
  session?: ClientSession,
): Promise<Types.ObjectId[]> {
  const query = roles
    .find({ isActive: true, permissionKeys: APPROVAL_HANDLE_PERMISSION })
    .select({ _id: 1 });
  if (session) query.session(session);
  const docs = await query.lean().exec();
  return docs.map((role) => role._id);
}

/** Approval inbox access also requires an active linked employee. Notification recipients do not use this policy. */
export async function findApproverEligibleUserIds(
  roles: Model<Role>,
  users: Model<User>,
  employees: Model<Employee>,
  session?: ClientSession,
  userIds?: readonly Types.ObjectId[],
): Promise<Types.ObjectId[]> {
  const roleIds = await findApproverEligibleRoleIds(roles, session);
  if (!roleIds.length) return [];
  const query = users
    .find({
      isActive: true,
      roleIds: { $in: roleIds },
      employeeId: { $exists: true, $ne: null },
      ...(userIds ? { _id: { $in: userIds } } : {}),
    })
    .select({ _id: 1, employeeId: 1 });
  if (session) query.session(session);
  const docs = await query.lean().exec();
  if (!docs.length) return [];
  const employeeQuery = employees.find({
    _id: { $in: docs.flatMap((user) => user.employeeId ? [user.employeeId] : []) },
    isActive: true,
  }).select({ _id: 1 });
  if (session) employeeQuery.session(session);
  const activeEmployees = new Set((await employeeQuery.lean().exec()).map((employee) => employee._id.toString()));
  return docs
    .filter((user) => user.employeeId && activeEmployees.has(user.employeeId.toString()))
    .map((user) => user._id);
}

/** Returns employee IDs linked to active users holding an active APPROVALS.HANDLE role. */
export async function findApproverEligibleEmployeeIds(
  roles: Model<Role>,
  users: Model<User>,
  session?: ClientSession,
): Promise<Types.ObjectId[]> {
  const roleIds = await findApproverEligibleRoleIds(roles, session);
  if (!roleIds.length) return [];
  const query = users
    .find({
      isActive: true,
      employeeId: { $exists: true, $ne: null },
      roleIds: { $in: roleIds },
    })
    .select({ employeeId: 1 });
  if (session) query.session(session);
  const docs = await query.lean().exec();
  return docs
    .map((user) => user.employeeId)
    .filter((employeeId): employeeId is Types.ObjectId => Boolean(employeeId));
}

/** Checks whether the linked employee has an active user account with an active APPROVALS.HANDLE role. */
export async function employeeHasApproverPermission(
  roles: Model<Role>,
  users: Model<User>,
  employeeId: string | Types.ObjectId,
  session?: ClientSession,
): Promise<boolean> {
  const userQuery = users
    .findOne({ employeeId, isActive: true })
    .select({ roleIds: 1 });
  if (session) userQuery.session(session);
  const user = await userQuery.lean().exec();
  if (!user?.roleIds?.length) return false;
  const roleQuery = roles.exists({
    _id: { $in: user.roleIds },
    isActive: true,
    permissionKeys: APPROVAL_HANDLE_PERMISSION,
  });
  if (session) roleQuery.session(session);
  return Boolean(await roleQuery);
}
