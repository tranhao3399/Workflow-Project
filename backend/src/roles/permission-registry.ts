export type PermissionMatrixColumn = 'VIEW' | 'CREATE' | 'UPDATE' | 'DELETE' | 'SPECIAL';

export interface PermissionDefinition {
  key: string;
  module: string;
  moduleLabel: string;
  label: string;
  matrixColumn: PermissionMatrixColumn;
  displayOrder: number;
}

export const PERMISSION_REGISTRY = [
  { key: 'NOTIFICATION.CREATE', module: 'NOTIFICATION', moduleLabel: 'Thông báo', label: 'Gửi thông báo', matrixColumn: 'CREATE', displayOrder: 10 },
  { key: 'USER.VIEW', module: 'USER', moduleLabel: 'Tài khoản người dùng', label: 'Xem', matrixColumn: 'VIEW', displayOrder: 10 },
  { key: 'USER.CREATE', module: 'USER', moduleLabel: 'Tài khoản người dùng', label: 'Tạo', matrixColumn: 'CREATE', displayOrder: 20 },
  { key: 'USER.UPDATE', module: 'USER', moduleLabel: 'Tài khoản người dùng', label: 'Chỉnh sửa', matrixColumn: 'UPDATE', displayOrder: 30 },
  { key: 'USER.RESET_PASSWORD', module: 'USER', moduleLabel: 'Tài khoản người dùng', label: 'Đặt lại mật khẩu', matrixColumn: 'SPECIAL', displayOrder: 60 },
  { key: 'EMPLOYEE.VIEW', module: 'EMPLOYEE', moduleLabel: 'Nhân viên', label: 'Xem', matrixColumn: 'VIEW', displayOrder: 10 },
  { key: 'EMPLOYEE.VIEW_ALL', module: 'EMPLOYEE', moduleLabel: 'Nhân viên', label: 'Xem nhân viên toàn tổ chức', matrixColumn: 'SPECIAL', displayOrder: 50 },
  { key: 'EMPLOYEE.CREATE', module: 'EMPLOYEE', moduleLabel: 'Nhân viên', label: 'Tạo', matrixColumn: 'CREATE', displayOrder: 20 },
  { key: 'EMPLOYEE.UPDATE', module: 'EMPLOYEE', moduleLabel: 'Nhân viên', label: 'Chỉnh sửa', matrixColumn: 'UPDATE', displayOrder: 30 },
  { key: 'DEPARTMENT.VIEW', module: 'DEPARTMENT', moduleLabel: 'Phòng ban', label: 'Xem', matrixColumn: 'VIEW', displayOrder: 10 },
  { key: 'DEPARTMENT.VIEW_ALL', module: 'DEPARTMENT', moduleLabel: 'Phòng ban', label: 'Xem phòng ban toàn tổ chức', matrixColumn: 'SPECIAL', displayOrder: 50 },
  { key: 'DEPARTMENT.CREATE', module: 'DEPARTMENT', moduleLabel: 'Phòng ban', label: 'Tạo', matrixColumn: 'CREATE', displayOrder: 20 },
  { key: 'DEPARTMENT.UPDATE', module: 'DEPARTMENT', moduleLabel: 'Phòng ban', label: 'Chỉnh sửa', matrixColumn: 'UPDATE', displayOrder: 30 },
  { key: 'DEPARTMENT.DELETE', module: 'DEPARTMENT', moduleLabel: 'Phòng ban', label: 'Xóa', matrixColumn: 'DELETE', displayOrder: 40 },
  { key: 'JOB_TITLE.VIEW', module: 'JOB_TITLE', moduleLabel: 'Chức danh', label: 'Xem', matrixColumn: 'VIEW', displayOrder: 10 },
  { key: 'JOB_TITLE.CREATE', module: 'JOB_TITLE', moduleLabel: 'Chức danh', label: 'Tạo', matrixColumn: 'CREATE', displayOrder: 20 },
  { key: 'JOB_TITLE.UPDATE', module: 'JOB_TITLE', moduleLabel: 'Chức danh', label: 'Chỉnh sửa', matrixColumn: 'UPDATE', displayOrder: 30 },
  { key: 'JOB_TITLE.DELETE', module: 'JOB_TITLE', moduleLabel: 'Chức danh', label: 'Xóa', matrixColumn: 'DELETE', displayOrder: 40 },
  { key: 'APPROVALS.HANDLE', module: 'REQUESTS', moduleLabel: 'Phiếu yêu cầu', label: 'Phê duyệt phiếu', matrixColumn: 'SPECIAL', displayOrder: 20 },
  { key: 'REQUESTS.VIEW_ALL', module: 'REQUESTS', moduleLabel: 'Phiếu yêu cầu', label: 'Xem tất cả phiếu', matrixColumn: 'SPECIAL', displayOrder: 30 },
  { key: 'FORM_BUILDER.VIEW', module: 'FORM_BUILDER', moduleLabel: 'Quản lý biểu mẫu', label: 'Xem', matrixColumn: 'VIEW', displayOrder: 10 },
  { key: 'FORM_BUILDER.CREATE', module: 'FORM_BUILDER', moduleLabel: 'Quản lý biểu mẫu', label: 'Tạo', matrixColumn: 'CREATE', displayOrder: 20 },
  { key: 'FORM_BUILDER.UPDATE', module: 'FORM_BUILDER', moduleLabel: 'Quản lý biểu mẫu', label: 'Chỉnh sửa', matrixColumn: 'UPDATE', displayOrder: 30 },
  { key: 'FORM_BUILDER.DELETE_DRAFT', module: 'FORM_BUILDER', moduleLabel: 'Quản lý biểu mẫu', label: 'Xóa', matrixColumn: 'DELETE', displayOrder: 40 },
  { key: 'FORM_BUILDER.PUBLISH', module: 'FORM_BUILDER', moduleLabel: 'Quản lý biểu mẫu', label: 'Xuất bản & bật/tắt', matrixColumn: 'SPECIAL', displayOrder: 50 },
  { key: 'WORKFLOW_BUILDER.VIEW', module: 'WORKFLOW_BUILDER', moduleLabel: 'Quản lý quy trình', label: 'Xem', matrixColumn: 'VIEW', displayOrder: 10 },
  { key: 'WORKFLOW_BUILDER.CREATE', module: 'WORKFLOW_BUILDER', moduleLabel: 'Quản lý quy trình', label: 'Tạo', matrixColumn: 'CREATE', displayOrder: 20 },
  { key: 'WORKFLOW_BUILDER.UPDATE', module: 'WORKFLOW_BUILDER', moduleLabel: 'Quản lý quy trình', label: 'Chỉnh sửa', matrixColumn: 'UPDATE', displayOrder: 30 },
  { key: 'WORKFLOW_BUILDER.DELETE_DRAFT', module: 'WORKFLOW_BUILDER', moduleLabel: 'Quản lý quy trình', label: 'Xóa', matrixColumn: 'DELETE', displayOrder: 40 },
  { key: 'WORKFLOW_BUILDER.PUBLISH', module: 'WORKFLOW_BUILDER', moduleLabel: 'Quản lý quy trình', label: 'Xuất bản & bật/tắt', matrixColumn: 'SPECIAL', displayOrder: 50 },
  { key: 'ROLE.VIEW', module: 'ROLE', moduleLabel: 'Vai trò & phân quyền', label: 'Xem', matrixColumn: 'VIEW', displayOrder: 10 },
  { key: 'ROLE.CREATE', module: 'ROLE', moduleLabel: 'Vai trò & phân quyền', label: 'Tạo', matrixColumn: 'CREATE', displayOrder: 20 },
  { key: 'ROLE.UPDATE', module: 'ROLE', moduleLabel: 'Vai trò & phân quyền', label: 'Chỉnh sửa', matrixColumn: 'UPDATE', displayOrder: 30 },
  { key: 'ROLE.DELETE', module: 'ROLE', moduleLabel: 'Vai trò & phân quyền', label: 'Xóa', matrixColumn: 'DELETE', displayOrder: 40 },
  { key: 'AUDIT_LOG.VIEW', module: 'AUDIT_LOG', moduleLabel: 'Nhật ký hệ thống', label: 'Xem', matrixColumn: 'VIEW', displayOrder: 10 },
  { key: 'WORKSPACE_MODULE.VIEW', module: 'WORKSPACE_MODULE', moduleLabel: 'Không gian làm việc', label: 'Xem', matrixColumn: 'VIEW', displayOrder: 10 },
  { key: 'WORKSPACE_MODULE.UPDATE', module: 'WORKSPACE_MODULE', moduleLabel: 'Không gian làm việc', label: 'Chỉnh sửa', matrixColumn: 'UPDATE', displayOrder: 30 },
] as const satisfies readonly PermissionDefinition[];

export const APPROVAL_HANDLE_PERMISSION = 'APPROVALS.HANDLE' as const;
export type PermissionKey = (typeof PERMISSION_REGISTRY)[number]['key'];
export const PERMISSION_KEYS = new Set<string>(PERMISSION_REGISTRY.map((permission) => permission.key));
export const ALL_PERMISSION_KEYS: PermissionKey[] = PERMISSION_REGISTRY.map((permission) => permission.key);
