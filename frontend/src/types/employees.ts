import type { UserRole } from "./auth";
import type { RequestStatus } from "./erp";

export interface DepartmentHierarchyItem {
  id: string;
  code?: string;
  name: string;
  unitType?: string;
}

export interface DirectManagerSummary {
  id: string;
  fullName: string;
  employeeCode: string;
}

export type EmployeeLeaveHistoryState = "USED" | "PENDING" | "REFUNDED" | "NONE";

export interface EmployeeLeaveHistoryItem {
  requestId: string;
  requestNo: string;
  title: string;
  status: RequestStatus;
  days: number;
  leaveState: EmployeeLeaveHistoryState;
  fromDate?: string;
  toDate?: string;
  submittedAt?: string;
  completedAt?: string;
  deductedAt?: string;
  refundedAt?: string;
}

export interface EmployeeAnnualLeaveSummary {
  totalDays?: number;
  usedDays: number;
  pendingDays: number;
  remainingDays?: number;
  availableDays?: number;
  history: EmployeeLeaveHistoryItem[];
}

export const employmentTypes = [
  "OFFICIAL",
  "FULL_TIME",
  "PART_TIME",
  "CONTRACT",
  "INTERN",
] as const;
export type EmploymentType = (typeof employmentTypes)[number];

export const genders = ["MALE", "FEMALE", "OTHER"] as const;
export type Gender = (typeof genders)[number];

export interface EmployeeAvatarMetadata {
  contentType: "image/jpeg" | "image/png";
  size: number;
  updatedAt: string;
}

export interface Employee {
  id: string;
  employeeCode: string;
  fullName: string;
  workEmail: string;
  department: string;
  departmentId?: string;
  workUnit?: string;
  workUnitName?: string;
  workUnitId?: string;
  workUnitType?: "COMPANY" | "REGION" | "STORE";
  position: string;
  positionId?: string;
  phone?: string;
  address?: string;
  dateOfBirth?: string;
  gender?: Gender;
  citizenId?: string;
  hiredAt?: string;
  annualLeaveDays?: number;
  employmentType?: EmploymentType;
  managerId?: string;
  managerName?: string;
  directManager?: DirectManagerSummary;
  departmentHierarchy?: DepartmentHierarchyItem[];
  annualLeave?: EmployeeAnnualLeaveSummary;
  isCompanyLeader?: boolean;
  isActive: boolean;
  userId?: string;
  avatarKey?: string;
  avatarUrl?: string;
  avatar?: EmployeeAvatarMetadata;
  createdAt: string;
  updatedAt: string;
}

export interface EmployeeFormValues {
  employeeCode: string;
  fullName: string;
  workEmail: string;
  department: string;
  departmentId?: string;
  workUnit?: string;
  workUnitId?: string;
  position: string;
  positionId?: string;
  phone?: string;
  address?: string;
  dateOfBirth?: string;
  gender?: Gender;
  citizenId?: string;
  hiredAt?: string;
  annualLeaveDays?: number;
  employmentType: EmploymentType;
  managerId?: string;
  managerName?: string;
  directManager?: DirectManagerSummary;
  departmentHierarchy?: DepartmentHierarchyItem[];
  annualLeave?: EmployeeAnnualLeaveSummary;
  isCompanyLeader?: boolean;
  isActive: boolean;
}

export interface AccountSummary {
  id: string;
  email: string;
  roles: UserRole[];
  isActive: boolean;
}
