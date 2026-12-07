import type { Types } from 'mongoose';

export interface FormAccessActorProfile {
  departmentId?: Types.ObjectId | string;
  workUnitId?: Types.ObjectId | string;
  positionId?: Types.ObjectId | string;
  positionCode?: string;
}

export interface DepartmentHierarchyNode {
  _id: Types.ObjectId | string;
  parentId?: Types.ObjectId | string | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function normalizeIdList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(
    value
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .map((item) => item.trim()),
  )];
}

function normalizeCodeList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(
    value
      .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
      .map((item) => item.trim().toUpperCase()),
  )];
}

/**
 * Builds a lookup mapping each department/unit ID to all of its ancestor IDs (including itself).
 */
export function buildDepartmentAncestorMap(
  departments: readonly DepartmentHierarchyNode[],
): Map<string, Set<string>> {
  const parentById = new Map<string, string>();
  for (const dept of departments) {
    const id = dept._id.toString();
    const parentId = dept.parentId?.toString();
    if (parentId && parentId !== id) {
      parentById.set(id, parentId);
    }
  }
  const ancestorsById = new Map<string, Set<string>>();
  for (const dept of departments) {
    const startId = dept._id.toString();
    const chain = new Set<string>([startId]);
    let current = parentById.get(startId);
    while (current && !chain.has(current)) {
      chain.add(current);
      current = parentById.get(current);
    }
    ancestorsById.set(startId, chain);
  }
  return ancestorsById;
}

function actorMatchesDepartment(
  actor: FormAccessActorProfile,
  allowedDepartmentIds: ReadonlySet<string>,
  ancestorIdsByDeptId?: ReadonlyMap<string, ReadonlySet<string>>,
): boolean {
  const unitCandidates = [
    actor.departmentId?.toString(),
    actor.workUnitId?.toString(),
  ].filter((value): value is string => Boolean(value));

  for (const unitId of unitCandidates) {
    if (allowedDepartmentIds.has(unitId)) {
      return true;
    }
    const ancestors = ancestorIdsByDeptId?.get(unitId);
    if (ancestors) {
      for (const ancestorId of ancestors) {
        if (allowedDepartmentIds.has(ancestorId)) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * Checks whether an employee matches a form's settings.accessScope configuration.
 * Defaults to true when accessScope is 'ALL' or unspecified.
 * When RESTRICTED, requires matching both allowedDepartmentIds and allowedPositionCodes.
 */
export function canActorAccessForm(
  settings: unknown,
  actor: FormAccessActorProfile | null | undefined,
  ancestorIdsByDeptId?: ReadonlyMap<string, ReadonlySet<string>>,
): boolean {
  if (!isRecord(settings) || settings.accessScope !== 'RESTRICTED') {
    return true;
  }
  const allowedDepartmentIds = new Set(normalizeIdList(settings.allowedDepartmentIds));
  const allowedPositionCodes = new Set(normalizeCodeList(settings.allowedPositionCodes));
  if (allowedDepartmentIds.size === 0 || allowedPositionCodes.size === 0) {
    return false;
  }
  if (!actor) {
    return false;
  }

  const matchesDepartment = actorMatchesDepartment(
    actor,
    allowedDepartmentIds,
    ancestorIdsByDeptId,
  );
  const positionCode =
    typeof actor.positionCode === 'string' ? actor.positionCode.trim().toUpperCase() : '';
  const matchesPosition = Boolean(positionCode && allowedPositionCodes.has(positionCode));

  return matchesDepartment && matchesPosition;
}
