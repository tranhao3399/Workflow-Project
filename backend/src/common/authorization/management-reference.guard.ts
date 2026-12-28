import { ConflictException } from '@nestjs/common';
import type { ClientSession, Model, Types } from 'mongoose';
import type { Department } from '../../departments/schemas/department.schema.js';
import type { Employee } from '../../employees/schemas/employee.schema.js';
import { queryWithSession } from '../database/serialized-transaction.js';

/** Keep management references valid when an employee loses approval eligibility. */
export async function requireNoManagementReferences(
  employees: Model<Employee>,
  departments: Model<Department>,
  employeeId: string | Types.ObjectId,
  session?: ClientSession,
): Promise<void> {
  // Keep session operations sequential and use the same APPROVAL_ELIGIBILITY lock
  // as the paths that assign managers, change account links or revoke permissions.
  const hasReports = await queryWithSession(employees.exists({
    managerId: employeeId, isActive: { $ne: false },
  }), session).exec();
  const hasManagedUnit = await queryWithSession(departments.exists({
    managerEmployeeId: employeeId, isActive: { $ne: false },
  }), session).exec();
  if (hasReports || hasManagedUnit) {
    throw new ConflictException({
      code: 'EMPLOYEE_HAS_MANAGEMENT_REFERENCES',
      message: 'Nhân viên đang quản lý nhân sự hoặc phụ trách đơn vị. Vui lòng thay người quản lý cho nhân sự và đơn vị liên quan trước khi ngưng hoạt động, thay đổi liên kết tài khoản hoặc thu hồi quyền phê duyệt.',
    });
  }
}
