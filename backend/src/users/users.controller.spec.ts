import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { Types } from 'mongoose';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { PermissionGuard } from '../common/authorization/permission.guard.js';
import type { RequestWithContext } from '../common/http/request-context.interface.js';
import { UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';

describe('UsersController independent password-reset permission', () => {
  const actorId = new Types.ObjectId().toString();
  const targetId = new Types.ObjectId().toString();
  let permissions: string[] = [];
  let app: INestApplication;
  const service = { updateManagedAccount: vi.fn().mockResolvedValue({ id: targetId, email: 'target@example.test' }) };
  const query = <T>(value: T) => ({ select() { return this; }, lean() { return this; }, exec: async () => value });
  const connection = {
    model: (name: string) => name === 'User'
      ? { findById: () => query({ _id: actorId, isActive: true, roleIds: [new Types.ObjectId()] }) }
      : { find: () => ({ select() { return this; }, lean() { return this; }, exec: async () => [{ permissionKeys: permissions }] }) },
  };

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [UsersController],
      providers: [{ provide: UsersService, useValue: service }],
    })
      .overrideGuard(JwtAuthGuard).useValue({ canActivate: (context: { switchToHttp(): { getRequest(): RequestWithContext } }) => {
        context.switchToHttp().getRequest().user = { id: actorId } as never;
        return true;
      } })
      .overrideGuard(PermissionGuard).useValue(new PermissionGuard(new Reflector(), connection as never))
      .compile();
    app = module.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true, forbidNonWhitelisted: true }));
    await app.init();
  });

  afterEach(() => { permissions = []; vi.clearAllMocks(); });
  afterAll(async () => { await app?.close(); });

  it('given only USER.RESET_PASSWORD, when resetting through the dedicated endpoint, then succeed without USER.UPDATE', async () => {
    permissions = ['USER.RESET_PASSWORD'];
    await request(app.getHttpServer()).patch(`/api/users/${targetId}/password`).send({ newPassword: 'NewPassword12345' }).expect(200);
    expect(service.updateManagedAccount).toHaveBeenCalledWith(expect.anything(), targetId, { newPassword: 'NewPassword12345' });
  });

  it('given only USER.VIEW, when resetting a password, then return 403 without changing the account', async () => {
    permissions = ['USER.VIEW'];
    await request(app.getHttpServer()).patch(`/api/users/${targetId}/password`).send({ newPassword: 'NewPassword12345' }).expect(403);
    expect(service.updateManagedAccount).not.toHaveBeenCalled();
  });

  it('given reset-only permission, when attaching a role change to a password reset, then reject the extra property', async () => {
    permissions = ['USER.RESET_PASSWORD'];
    await request(app.getHttpServer()).patch(`/api/users/${targetId}/password`).send({ newPassword: 'NewPassword12345', roleIds: [new Types.ObjectId().toString()] }).expect(400);
    expect(service.updateManagedAccount).not.toHaveBeenCalled();
  });

  it('given reset-only permission, when attempting a general account edit, then retain the USER.UPDATE restriction', async () => {
    permissions = ['USER.RESET_PASSWORD'];
    await request(app.getHttpServer()).patch(`/api/users/${targetId}`).send({ email: 'changed@example.test' }).expect(403);
    expect(service.updateManagedAccount).not.toHaveBeenCalled();
  });

  it('given reset permission, when submitting an empty password, then return 400', async () => {
    permissions = ['USER.RESET_PASSWORD'];
    await request(app.getHttpServer()).patch(`/api/users/${targetId}/password`).send({ newPassword: '' }).expect(400);
    expect(service.updateManagedAccount).not.toHaveBeenCalled();
  });
});
