import type { Employee } from '../types/employees';
import { normalizeSearchText } from './formatters';

export interface EmployeeHierarchyNode {
  employee: Employee;
  children: EmployeeHierarchyNode[];
  hasExternalManager?: boolean;
}

export interface EmployeeHierarchyForest {
  roots: EmployeeHierarchyNode[];
  unassignedRoots: EmployeeHierarchyNode[];
}

export interface BuildEmployeeHierarchyOptions {
  companyLeaderIds?: ReadonlySet<string>;
}

const TOP_LEADER_POSITIONS = new Set([
  'tong giam doc',
  'chu tich',
  'chu tich hdqt',
  'giam doc dieu hanh',
  'ceo',
]);

function compareEmployees(left: Employee, right: Employee): number {
  return left.fullName.localeCompare(right.fullName, 'vi');
}

function isTopCompanyLeader(
  employee: Employee,
  companyLeaderIds?: ReadonlySet<string>,
): boolean {
  if (employee.isCompanyLeader) return true;
  if (companyLeaderIds?.has(employee.id)) return true;
  const normalizedPosition = normalizeSearchText(employee.position ?? '');
  if (!normalizedPosition) return false;
  if (TOP_LEADER_POSITIONS.has(normalizedPosition)) return true;
  if (
    normalizedPosition === 'giam doc' &&
    (employee.workUnitType === 'COMPANY' || !companyLeaderIds?.size)
  ) {
    return true;
  }
  return false;
}

export function buildEmployeeHierarchy(
  employees: readonly Employee[],
  options: BuildEmployeeHierarchyOptions = {},
): EmployeeHierarchyForest {
  const employeesById = new Map(employees.map((employee) => [employee.id, employee]));
  const childrenByManagerId = new Map<string, string[]>();
  const primaryRootIds: string[] = [];
  const externalManagerRootIds = new Set<string>();
  const unassignedIds: string[] = [];

  for (const employee of employees) {
    if (!employee.managerId) {
      if (isTopCompanyLeader(employee, options.companyLeaderIds)) {
        primaryRootIds.push(employee.id);
      } else {
        unassignedIds.push(employee.id);
      }
      continue;
    }
    if (!employeesById.has(employee.managerId)) {
      primaryRootIds.push(employee.id);
      externalManagerRootIds.add(employee.id);
      continue;
    }
    childrenByManagerId.set(employee.managerId, [
      ...(childrenByManagerId.get(employee.managerId) ?? []),
      employee.id,
    ]);
  }

  const visited = new Set<string>();
  const buildNode = (
    employeeId: string,
    ancestors: ReadonlySet<string>,
  ): EmployeeHierarchyNode | null => {
    const employee = employeesById.get(employeeId);
    if (!employee || ancestors.has(employeeId)) return null;
    visited.add(employeeId);
    const nextAncestors = new Set(ancestors).add(employeeId);
    const children = (childrenByManagerId.get(employeeId) ?? [])
      .map((childId) => buildNode(childId, nextAncestors))
      .filter((node): node is EmployeeHierarchyNode => Boolean(node))
      .sort((left, right) => compareEmployees(left.employee, right.employee));
    return {
      employee,
      children,
      ...(externalManagerRootIds.has(employeeId) ? { hasExternalManager: true } : {}),
    };
  };

  const buildRoots = (ids: readonly string[]) => ids
    .map((id) => buildNode(id, new Set()))
    .filter((node): node is EmployeeHierarchyNode => Boolean(node));

  const roots = buildRoots(primaryRootIds).sort((left, right) => {
    const leftExternal = Boolean(left.hasExternalManager);
    const rightExternal = Boolean(right.hasExternalManager);
    if (leftExternal !== rightExternal) return leftExternal ? 1 : -1;
    return compareEmployees(left.employee, right.employee);
  });

  const unassignedRoots = buildRoots(unassignedIds).sort((left, right) =>
    compareEmployees(left.employee, right.employee),
  );

  // Existing malformed data may contain a closed cycle with no root. Keep it
  // visible for administrators instead of silently dropping those employees.
  for (const employee of [...employees].sort(compareEmployees)) {
    if (visited.has(employee.id)) continue;
    const node = buildNode(employee.id, new Set());
    if (node) unassignedRoots.push(node);
  }

  unassignedRoots.sort((left, right) => compareEmployees(left.employee, right.employee));

  return { roots, unassignedRoots };
}

export function filterEmployeeHierarchy(
  nodes: readonly EmployeeHierarchyNode[],
  matchingIds: ReadonlySet<string>,
): EmployeeHierarchyNode[] {
  return nodes.flatMap((node) => {
    const children = filterEmployeeHierarchy(node.children, matchingIds);
    return matchingIds.has(node.employee.id) || children.length > 0
      ? [{ ...node, children }]
      : [];
  });
}

export function collectExpandedEmployeeIds(
  nodes: readonly EmployeeHierarchyNode[],
): Set<string> {
  const result = new Set<string>();
  const visit = (node: EmployeeHierarchyNode) => {
    if (node.children.length > 0) result.add(node.employee.id);
    node.children.forEach(visit);
  };
  nodes.forEach(visit);
  return result;
}
