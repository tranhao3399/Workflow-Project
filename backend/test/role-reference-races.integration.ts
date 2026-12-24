import { createConnection, type Connection, type Model, Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Role, RoleSchema } from '../src/roles/schemas/role.schema.js';
import { User, UserSchema } from '../src/users/schemas/user.schema.js';
import { RolesService } from '../src/roles/roles.service.js';
import { UsersService } from '../src/users/users.service.js';

const dbName = `workflow_role_references_${process.pid}_${Date.now()}_test`;

describe('role references under concurrent account creation, assignment and deletion', () => {
  let connection: Connection;
  let roles: Model<Role>;
  let users: Model<User>;
  let roleService: RolesService;
  let userService: UsersService;
  const audit = { record: vi.fn() };
  const context = { user: { id: new Types.ObjectId().toString() } } as never;

  beforeAll(async () => {
    connection = await createConnection(process.env.MONGODB_TEST_URI ?? 'mongodb://127.0.0.1:27031/?replicaSet=codexRoleFixes', { dbName, serverSelectionTimeoutMS: 5000 }).asPromise();
    roles = connection.model(Role.name, RoleSchema);
    users = connection.model(User.name, UserSchema);
    await Promise.all([roles.init(), users.init()]);
    roleService = new RolesService(roles, users, audit as never, undefined, connection);
    userService = new UsersService(users, {} as never, roles, {} as never, {} as never, {} as never, audit as never, {} as never, {} as never, undefined, undefined, connection);
  });
  beforeEach(async () => {
    vi.restoreAllMocks();
    audit.record.mockReset().mockResolvedValue(undefined);
    await Promise.all([roles.deleteMany({}), users.deleteMany({})]);
  });
  afterAll(async () => {
    if (!connection) return;
    if (connection.name !== dbName || !dbName.startsWith('workflow_role_references_') || !dbName.endsWith('_test')) throw new Error('Unexpected test database');
    await connection.dropDatabase();
    await connection.close();
  });

  async function setup(operation: 'create' | 'assign') {
    const role = await roles.create({ key: 'TARGET', name: 'Target role', nameNormalized: 'target role', permissionKeys: ['DASHBOARD.VIEW'], isActive: true, isSystem: false });
    const base = await roles.create({ key: 'BASE', name: 'Base role', nameNormalized: 'base role', permissionKeys: [], isActive: true, isSystem: false });
    const existing = await users.create({ email: 'existing@example.test', passwordHash: 'test-fixture', roleIds: [base._id], isActive: true });
    const mutate = () => operation === 'create'
      ? userService.createManagedAccount(context, { email: 'created@example.test', temporaryPassword: 'ValidPass123!', roleIds: [role.id], isActive: true })
      : userService.addManagedRoles(context, existing.id, [role.id]);
    return { role, mutate, existing };
  }

  it.each(['create', 'assign'] as const)('when %s wins the shared lock, deletion rechecks committed references and returns 409', async (operation) => {
    const { role, mutate } = await setup(operation);
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const original = roles.find.bind(roles);
    let held = false;
    vi.spyOn(roles, 'find').mockImplementation((...args) => {
      const query = original(...args);
      const execute = query.exec.bind(query);
      vi.spyOn(query, 'exec').mockImplementation(async () => {
        const rows = await execute();
        if (!held && query.getOptions().session && rows.some((row) => row._id.equals(role._id))) {
          held = true; entered.resolve(); await release.promise;
        }
        return rows;
      });
      return query;
    });
    const mutation = mutate();
    await entered.promise;
    const deletion = roleService.remove(context, role.id).then(() => ({ status: 200 }), (error: { status: number }) => ({ status: error.status }));
    release.resolve();
    await mutation;
    expect(await deletion).toEqual({ status: 409 });
    expect(await roles.exists({ _id: role._id })).toBeTruthy();
    expect(await users.countDocuments({ roleIds: role._id })).toBe(1);
  });

  it.each(['create', 'assign'] as const)('when deletion wins, concurrent %s revalidates role existence and leaves no orphan reference', async (operation) => {
    const { role, mutate } = await setup(operation);
    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const original = roles.deleteOne.bind(roles);
    vi.spyOn(roles, 'deleteOne').mockImplementation((...args) => {
      const query = original(...args);
      const execute = query.exec.bind(query);
      vi.spyOn(query, 'exec').mockImplementation(async () => { entered.resolve(); await release.promise; return execute(); });
      return query;
    });
    const deletion = roleService.remove(context, role.id);
    await entered.promise;
    const mutation = mutate().then(() => ({ status: 200 }), (error: { status: number }) => ({ status: error.status }));
    release.resolve();
    await deletion;
    expect(await mutation).toEqual({ status: 400 });
    expect(await roles.exists({ _id: role._id })).toBeNull();
    expect(await users.countDocuments({ roleIds: role._id })).toBe(0);
  });

  it('rolls back account creation when its audit fails in the same transaction', async () => {
    const { role, mutate } = await setup('create');
    audit.record.mockRejectedValueOnce(new Error('Audit failure'));
    await expect(mutate()).rejects.toThrow('Audit failure');
    expect(await users.countDocuments({ roleIds: role._id })).toBe(0);
    expect(await roles.exists({ _id: role._id })).toBeTruthy();
    expect(audit.record.mock.calls[0][2]).toBeDefined();
  });

  it('rolls back role deletion when its audit fails in the same transaction', async () => {
    const { role } = await setup('assign');
    audit.record.mockRejectedValueOnce(new Error('Audit failure'));
    await expect(roleService.remove(context, role.id)).rejects.toThrow('Audit failure');
    expect(await roles.exists({ _id: role._id })).toBeTruthy();
    expect(audit.record.mock.calls[0][2]).toBeDefined();
  });
});
