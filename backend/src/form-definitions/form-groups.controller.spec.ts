import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants.js';
import { Reflector } from '@nestjs/core';
import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { PermissionGuard } from '../common/authorization/permission.guard.js';
import { User } from '../users/schemas/user.schema.js';
import { FormGroupsController } from './form-groups.controller.js';

function authorize(permissionKeys: string[], isActive = true) {
  const roleId = new Types.ObjectId();
  const chain = (value: unknown) => ({ select: () => ({ lean: () => ({ exec: async () => value }) }) });
  const connection = {
    model: (name: string) => name === User.name
      ? { findById: () => chain({ isActive, roleIds: [roleId] }) }
      : { find: () => chain([{ permissionKeys }]) },
  };
  const request = { user: { id: new Types.ObjectId().toString() } };
  const context = {
    getHandler: () => FormGroupsController.prototype.findForms,
    getClass: () => FormGroupsController,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return new PermissionGuard(new Reflector(), connection as never).canActivate(context);
}

describe('Form group forms authorization', () => {
  it('given the group forms endpoint, when inspecting its guards, then require both authentication and permission checks', () => {
    expect(Reflect.getMetadata(GUARDS_METADATA, FormGroupsController)).toEqual([JwtAuthGuard, PermissionGuard]);
  });

  it('given an active user with form viewing permission, when listing group forms, then allow access without edit permission', async () => {
    await expect(authorize(['FORM_BUILDER.VIEW'])).resolves.toBe(true);
  });

  it('given a user without form viewing permission, when listing group forms, then reject access', async () => {
    await expect(authorize(['FORM_BUILDER.CREATE'])).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('given an inactive user with form viewing permission, when listing group forms, then reject access', async () => {
    await expect(authorize(['FORM_BUILDER.VIEW'], false)).rejects.toBeInstanceOf(ForbiddenException);
  });
});
