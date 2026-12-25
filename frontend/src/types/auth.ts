import type {
  DepartmentHierarchyItem,
  DirectManagerSummary,
  EmployeeAnnualLeaveSummary,
  EmploymentType,
  Gender,
} from './employees'

export const userRoles = ['EMPLOYEE', 'MANAGER', 'ACCOUNTANT', 'DIRECTOR', 'ADMIN'] as const

export type UserRole = (typeof userRoles)[number]

export interface AuthUser {
  id: string
  fullName: string
  email: string
  role: UserRole
  department: string
  isActive: boolean
  createdAt: string
  updatedAt: string
  avatarUrl?: string
  employeeId?: string
  employeeCode?: string
  position?: string
  workEmail?: string
  phone?: string
  address?: string
  dateOfBirth?: string
  gender?: Gender
  citizenId?: string
  hiredAt?: string
  employmentType?: EmploymentType
  workUnitName?: string
  annualLeaveDays?: number
  departmentHierarchy?: DepartmentHierarchyItem[]
  directManager?: DirectManagerSummary
  annualLeave?: EmployeeAnnualLeaveSummary
  roles?: UserRole[]
  hasManagedScope?: boolean
  hasFollowedRequests?: boolean
  permissionKeys?: string[]
}

export interface LoginResponse {
  accessToken: string
  accessTokenExpiresAt: string
  sessionExpiresAt: string
  user: AuthUser
}

export interface LoginInput {
  email: string
  password: string
}
