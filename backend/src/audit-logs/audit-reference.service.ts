import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { ClientSession, Connection, Types } from 'mongoose';
import type { AuditChangeSet, AuditIdentity } from './schemas/audit-log.schema.js';

const REFERENCES: Readonly<Record<string, string>> = {
  departmentId: 'departments', workUnitId: 'departments', parentId: 'departments',
  positionId: 'positions', positionIds: 'positions', positions: 'positions',
  managerId: 'employees', managerEmployeeId: 'employees', employeeId: 'employees',
  userId: 'users', userIds: 'users', assigneeId: 'users', approverId: 'users',
  roles: 'roles', roleIds: 'roles', visibleToRoles: 'roles',
  allowedDepartmentIds: 'departments', allowedPositionCodes: 'positions',
  groupId: 'form_groups', formId: 'form_definitions', formDefinitionId: 'form_definitions',
  workflowId: 'workflow_definitions', workflowDefinitionId: 'workflow_definitions',
};

/** Resolve only when recording an event. Never reconstruct historical names on reads. */
@Injectable()
export class AuditReferenceService {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  async snapshot(changes: AuditChangeSet, session?: ClientSession): Promise<AuditChangeSet> {
    const identifiers = new Map<string, Set<string>>();
    const identifier = (value: unknown): string => {
      if (value instanceof Types.ObjectId) return value.toHexString();
      if (value && typeof value === 'object' && 'id' in value) return String(value.id);
      if (value && typeof value === 'object' && '_id' in value) return String(value._id);
      return typeof value === 'string' ? value : '';
    };
    const entries = (value: Record<string, unknown>, prefix = ''): Array<[string, unknown]> =>
      Object.entries(value).flatMap(([key, item]): Array<[string, unknown]> => {
        const path = prefix ? `${prefix}.${key}` : key;
        if (REFERENCES[key]) return [[path, item]];
        if (Array.isArray(item)) return item.flatMap((child, index) =>
          child && typeof child === 'object' ? entries(child as Record<string, unknown>, `${path}.${index}`) : []);
        return item && typeof item === 'object' ? entries(item as Record<string, unknown>, path) : [];
      });
    for (const side of [changes.before, changes.after]) {
      for (const [path, value] of entries(side ?? {})) {
        const collection = REFERENCES[path.split('.').at(-1)!];
        if (!collection) continue;
        const ids = identifiers.get(collection) ?? new Set<string>();
        for (const item of Array.isArray(value) ? value : [value]) {
          const id = identifier(item);
          if (id) ids.add(id);
        }
        identifiers.set(collection, ids);
      }
    }
    const lookup = new Map<string, Map<string, AuditIdentity>>();
    for (const [collection, identifiersForType] of identifiers) {
      const ids = [...identifiersForType];
      const objectIds = ids.filter((id) => /^[a-f\d]{24}$/i.test(id)).map((id) => new Types.ObjectId(id));
      const filter = collection === 'roles'
        ? { $or: [{ _id: { $in: objectIds } }, { key: { $in: ids } }] }
        : collection === 'positions' ? { $or: [{ _id: { $in: objectIds } }, { code: { $in: ids } }] }
        : { _id: { $in: objectIds } };
      // Explicit projection prevents credentials and personal profile data entering a log.
      const rows = await this.connection.collection(collection).find(filter, {
        session, projection: { _id: 1, code: 1, key: 1, name: 1, employeeCode: 1,
          fullName: 1, email: 1, displayName: 1, employeeId: 1 },
      }).toArray();
      const linkedEmployeeIds = collection === 'users' ? rows.flatMap((row) => row.employeeId ? [row.employeeId] : []) : [];
      const profiles = linkedEmployeeIds.length ? await this.connection.collection('employees').find({ _id: { $in: linkedEmployeeIds } }, {
        session, projection: { fullName: 1, employeeCode: 1 },
      }).toArray() : [];
      const profileById = new Map(profiles.map((profile) => [String(profile._id), profile]));
      const found = new Map<string, AuditIdentity>();
      for (const row of rows) {
        let name = row.fullName ?? row.name ?? row.displayName ?? row.email;
        let code = row.employeeCode ?? row.code ?? row.key;
        if (collection === 'users' && row.employeeId) {
          const employee = profileById.get(String(row.employeeId));
          name = employee?.fullName ?? name;
          code = employee?.employeeCode ?? row.email;
        }
        const identity: AuditIdentity = {
          id: String(row._id), type: collection,
          ...(typeof code === 'string' ? { code } : {}),
          ...(typeof name === 'string' ? { name } : {}),
        };
        found.set(identity.id, identity);
        if (collection === 'roles' && typeof row.key === 'string') found.set(row.key, identity);
        if (collection === 'positions' && typeof row.code === 'string') found.set(row.code, identity);
      }
      lookup.set(collection, found);
    }
    const references: NonNullable<AuditChangeSet['references']> = {};
    for (const side of ['before', 'after'] as const) {
      const snapshot: Record<string, AuditIdentity | AuditIdentity[] | null> = {};
      for (const [key, value] of entries(changes[side] ?? {})) {
        const collection = REFERENCES[key.split('.').at(-1)!];
        if (!collection) continue;
        const resolve = (item: unknown): AuditIdentity => {
          const id = identifier(item);
          const provided = changes.references?.[side]?.[key];
          const recorded = (Array.isArray(provided) ? provided : provided ? [provided] : []).find(identity => identity.id === id && (identity.name || identity.code));
          if (recorded) return recorded;
          const found = lookup.get(collection)?.get(id);
          if (found) return found;
          // Some association events already contain an immutable identity.
          const stored = item && typeof item === 'object' ? item as Record<string, unknown> : {};
          return { id, type: collection,
            ...(typeof stored.code === 'string' ? { code: stored.code } : {}),
            ...(typeof stored.name === 'string' ? { name: stored.name } : {}),
          };
        };
        snapshot[key] = value == null || value === '' ? null
          : Array.isArray(value) ? value.map(resolve) : resolve(value);
      }
      if (Object.keys(snapshot).length) references[side] = snapshot;
    }
    return Object.keys(references).length ? { ...changes, references } : changes;
  }
}
