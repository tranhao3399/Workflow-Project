import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants.js';
import { Reflector } from '@nestjs/core';
import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard.js';
import { FormGroupsController } from '../../form-definitions/form-groups.controller.js';
import { JobTitlesController } from '../../positions/job-titles.controller.js';
import { WorkspaceModulesController } from '../../workspace-modules/workspace-modules.controller.js';
import { User } from '../../users/schemas/user.schema.js';
import { PermissionGuard } from './permission.guard.js';

const endpoints = [
  { name: 'group history', controller: FormGroupsController, handler: FormGroupsController.prototype.activity, permission: 'FORM_BUILDER.VIEW' },
  { name: 'job-title history', controller: JobTitlesController, handler: JobTitlesController.prototype.activity, permission: 'JOB_TITLE.VIEW' },
  { name: 'batch module update', controller: WorkspaceModulesController, handler: WorkspaceModulesController.prototype.updateBatch, permission: 'WORKSPACE_MODULE.UPDATE' },
];

function authorize(endpoint: typeof endpoints[number], permissionKeys: string[]) {
  const query = (value: unknown) => ({ select: () => ({ lean: () => ({ exec: async () => value }) }) });
  const connection = { model: (name: string) => name === User.name
    ? { findById: () => query({ isActive: true, roleIds: [new Types.ObjectId()] }) }
    : { find: () => query([{ permissionKeys }]) } };
  const context = {
    getHandler: () => endpoint.handler,
    getClass: () => endpoint.controller,
    switchToHttp: () => ({ getRequest: () => ({ user: { id: new Types.ObjectId().toString() } }) }),
  } as unknown as ExecutionContext;
  return new PermissionGuard(new Reflector(), connection as never).canActivate(context);
}

describe('Scoped history and atomic configuration permissions', () => {
  it.each(endpoints)('given $name, when checking route guards, then require authentication and authorization', (endpoint) => {
    expect(Reflect.getMetadata(GUARDS_METADATA, endpoint.controller)).toEqual([JwtAuthGuard, PermissionGuard]);
  });

  it.each(endpoints)('given the owning permission for $name, when accessing it, then allow without global audit permission', async (endpoint) => {
    await expect(authorize(endpoint, [endpoint.permission])).resolves.toBe(true);
  });

  it.each(endpoints)('given only unrelated permissions for $name, when accessing it, then reject access', async (endpoint) => {
    await expect(authorize(endpoint, ['AUDIT_LOG.VIEW'])).rejects.toBeInstanceOf(ForbiddenException);
  });
});
