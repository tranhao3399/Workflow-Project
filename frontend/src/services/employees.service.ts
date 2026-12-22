import type { Employee, EmployeeFormValues } from "../types/employees";
import { apiClient, apiFormDataClient } from "./api-client";
import type { ApiDataResponse } from "./api-client";

interface EmployeeApiResponse extends Omit<Employee, "id"> {
  _id?: string;
  id?: string;
}
type CreateEmployeeValues = Omit<
  EmployeeFormValues,
  "employeeCode" | "workUnit" | "department" | "position"
>;

export type EmployeeSortField = "employeeCode" | "fullName" | "workEmail" | "employmentType" | "isActive" | "createdAt";

export interface EmployeeListQuery {
  search?: string;
  departmentId?: string;
  workUnitId?: string;
  includeChildren?: boolean;
  positionId?: string;
  employmentType?: Employee["employmentType"];
  isActive?: boolean;
  hasAccount?: boolean;
  hiredThisMonth?: boolean;
  sortBy?: EmployeeSortField;
  sortOrder?: "asc" | "desc";
  page?: number;
  limit?: number;
}

export interface EmployeePagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface EmployeeFilterOption {
  id: string;
  code: string;
  name: string;
  unitType: "COMPANY" | "REGION" | "STORE" | "FUNCTIONAL" | "UNCLASSIFIED";
  parentId?: string;
  managerEmployeeId?: string;
}

export interface EmployeePositionFilterOption {
  id: string;
  code: string;
  name: string;
}

export interface EmployeeFilterOptions {
  departments: EmployeeFilterOption[];
  workUnits: EmployeeFilterOption[];
  positions: EmployeePositionFilterOption[];
}

function fromApi(value: EmployeeApiResponse): Employee {
  return { ...value, id: value.id ?? value._id ?? "" };
}

export async function getEmployeePage(query: EmployeeListQuery = {}): Promise<{
  data: Employee[];
  pagination: EmployeePagination;
}> {
  const parameters = new URLSearchParams();
  if (query.search?.trim()) parameters.set("search", query.search.trim());
  if (query.departmentId) parameters.set("departmentId", query.departmentId);
  if (query.workUnitId) parameters.set("workUnitId", query.workUnitId);
  if (query.includeChildren !== undefined)
    parameters.set("includeChildren", String(query.includeChildren));
  if (query.positionId) parameters.set("positionId", query.positionId);
  if (query.employmentType)
    parameters.set("employmentType", query.employmentType);
  if (query.isActive !== undefined)
    parameters.set("isActive", String(query.isActive));
  if (query.hasAccount !== undefined)
    parameters.set("hasAccount", String(query.hasAccount));
  if (query.hiredThisMonth !== undefined)
    parameters.set("hiredThisMonth", String(query.hiredThisMonth));
  if (query.sortBy) parameters.set("sortBy", query.sortBy);
  if (query.sortOrder) parameters.set("sortOrder", query.sortOrder);
  parameters.set("page", String(query.page ?? 1));
  parameters.set("limit", String(query.limit ?? 10));
  const result = await apiClient<{
    data: EmployeeApiResponse[];
    pagination: EmployeePagination;
  }>(`/employees?${parameters.toString()}`);
  return { data: result.data.map(fromApi), pagination: result.pagination };
}

export async function getEmployeeHierarchy(
  query: Omit<EmployeeListQuery, "search" | "sortBy" | "sortOrder" | "page" | "limit"> = {},
): Promise<Employee[]> {
  const firstPage = await getEmployeePage({
    ...query,
    sortBy: "fullName",
    sortOrder: "asc",
    page: 1,
    limit: 100,
  });
  if (firstPage.pagination.totalPages <= 1) return firstPage.data;

  const remainingPages = await Promise.all(
    Array.from(
      { length: firstPage.pagination.totalPages - 1 },
      (_, index) => getEmployeePage({
        ...query,
        sortBy: "fullName",
        sortOrder: "asc",
        page: index + 2,
        limit: 100,
      }),
    ),
  );
  return [firstPage, ...remainingPages].flatMap((result) => result.data);
}

export async function getEmployeeFilterOptions(): Promise<EmployeeFilterOptions> {
  return (
    await apiClient<ApiDataResponse<EmployeeFilterOptions>>(
      "/employees/filter-options",
    )
  ).data;
}

export async function getEmployeeById(
  employeeId: string,
): Promise<Employee | null> {
  try {
    return fromApi(
      (
        await apiClient<ApiDataResponse<EmployeeApiResponse>>(
          `/employees/${encodeURIComponent(employeeId)}`,
        )
      ).data,
    );
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "status" in error &&
      error.status === 404
    )
      return null;
    throw error;
  }
}

export async function getNextEmployeeCode(): Promise<string> {
  return (await apiClient<ApiDataResponse<string>>("/employees/next-code"))
    .data;
}

export async function createEmployee(
  values: CreateEmployeeValues,
): Promise<Employee> {
  return fromApi(
    (
      await apiClient<ApiDataResponse<EmployeeApiResponse>>("/employees", {
        method: "POST",
        body: JSON.stringify({
          fullName: values.fullName, workEmail: values.workEmail,
          departmentId: values.departmentId, workUnitId: values.workUnitId, positionId: values.positionId,
          phone: values.phone, address: values.address, dateOfBirth: values.dateOfBirth,
          gender: values.gender, citizenId: values.citizenId, hiredAt: values.hiredAt,
          annualLeaveDays: values.annualLeaveDays, employmentType: values.employmentType,
          managerId: values.managerId, isActive: values.isActive,
        }),
      })
    ).data,
  );
}

export async function getActiveEmployeeOptions(): Promise<Employee[]> {
  const first = await getEmployeePage({ isActive: true, page: 1, limit: 100 });
  if (first.pagination.totalPages <= 1) return first.data;
  const remaining = await Promise.all(
    Array.from({ length: first.pagination.totalPages - 1 }, (_, index) =>
      getEmployeePage({ isActive: true, page: index + 2, limit: 100 }),
    ),
  );
  return [...first.data, ...remaining.flatMap((page) => page.data)];
}

export interface EmployeeManagerOption {
  id: string;
  employeeCode: string;
  fullName: string;
  departmentId: string;
  workUnitId?: string;
  isActive: boolean;
}

export async function getEmployeeManagerOptions(): Promise<EmployeeManagerOption[]> {
  const result = await apiClient<ApiDataResponse<EmployeeManagerOption[]>>(
    "/employees/manager-options",
  );
  return result.data;
}

export async function uploadEmployeeAvatar(
  employeeId: string,
  file: File,
): Promise<Employee> {
  const formData = new FormData();
  formData.append("file", file);
  return fromApi(
    (
      await apiFormDataClient<ApiDataResponse<EmployeeApiResponse>>(
        `/employees/${encodeURIComponent(employeeId)}/avatar`,
        "POST",
        formData,
      )
    ).data,
  );
}

export async function removeEmployeeAvatar(
  employeeId: string,
): Promise<Employee> {
  return fromApi(
    (
      await apiClient<ApiDataResponse<EmployeeApiResponse>>(
        `/employees/${encodeURIComponent(employeeId)}/avatar`,
        { method: "DELETE" },
      )
    ).data,
  );
}

export async function updateEmployee(
  employeeId: string,
  values: Omit<
    Partial<EmployeeFormValues>,
    "annualLeaveDays" | "gender" | "citizenId"
  > & {
    annualLeaveDays?: number | null;
    gender?: EmployeeFormValues["gender"] | null;
    citizenId?: string | null;
  },
): Promise<Employee> {
  const {
    employeeCode: _employeeCode,
    workUnit: _workUnit,
    ...payload
  } = values;
  return fromApi(
    (
      await apiClient<ApiDataResponse<EmployeeApiResponse>>(
        `/employees/${encodeURIComponent(employeeId)}`,
        { method: "PATCH", body: JSON.stringify(payload) },
      )
    ).data,
  );
}
