import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { Connection } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { PermissionGuard } from '../common/authorization/permission.guard.js';
import { FormDefinitionsController } from '../form-definitions/form-definitions.controller.js';
import { WorkflowDefinitionsController } from '../workflow-definitions/workflow-definitions.controller.js';
import { DefinitionActivityQueryDto } from './dto/definition-activity-query.dto.js';

describe('Definition activity access', () => {
  const cases = [
    { controller: FormDefinitionsController, permission: 'FORM_BUILDER.VIEW', otherPermission: 'WORKFLOW_BUILDER.VIEW' },
    { controller: WorkflowDefinitionsController, permission: 'WORKFLOW_BUILDER.VIEW', otherPermission: 'FORM_BUILDER.VIEW' },
  ];

  for (const { controller, permission, otherPermission } of cases) {
    const authorize = (permissionKeys: string[]) => {
      const chain = (value: unknown) => ({ select: vi.fn().mockReturnThis(), lean: vi.fn().mockReturnThis(), exec: vi.fn().mockResolvedValue(value) });
      const connection = { model: vi.fn((name: string) => name === 'User'
        ? { findById: vi.fn().mockReturnValue(chain({ isActive: true, roleIds: ['507f1f77bcf86cd799439012'] })) }
        : { find: vi.fn().mockReturnValue(chain([{ permissionKeys }])) }) } as unknown as Connection;
      const request = { user: { id: '507f1f77bcf86cd799439011' } };
      const context = {
        getHandler: () => controller.prototype.activity,
        getClass: () => controller,
        switchToHttp: () => ({ getRequest: () => request }),
      } as unknown as ExecutionContext;
      return new PermissionGuard(new Reflector(), connection).canActivate(context);
    };

    it(`given ${permission} without global audit access, when reading definition history, then allow access`, async () => {
      await expect(authorize([permission])).resolves.toBe(true);
    });

    it(`given only ${otherPermission} or global audit access, when reading history requiring ${permission}, then deny access`, async () => {
      await expect(authorize([otherPermission, 'AUDIT_LOG.VIEW'])).rejects.toBeInstanceOf(ForbiddenException);
      await expect(authorize([])).rejects.toBeInstanceOf(ForbiddenException);
    });
  }

  it('given invalid pagination or an attempt to change resource scope, when validating history queries, then reject them', async () => {
    for (const input of [{ page: '0' }, { limit: '51' }, { page: '1.5' }, { resourceId: 'another-definition' }]) {
      const errors = await validate(plainToInstance(DefinitionActivityQueryDto, input), { whitelist: true, forbidNonWhitelisted: true });
      expect(errors.length).toBeGreaterThan(0);
    }
    const query = plainToInstance(DefinitionActivityQueryDto, { page: '2', limit: '5' });
    expect(await validate(query)).toEqual([]);
    expect(query).toMatchObject({ page: 2, limit: 5 });
  });
});
