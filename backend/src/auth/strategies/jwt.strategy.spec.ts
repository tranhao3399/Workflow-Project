import { describe, expect, it, vi } from 'vitest';
import { JwtStrategy } from './jwt.strategy.js';

describe('JwtStrategy credential-version validation', () => {
  function setup(userVersion?: number, sessionVersion?: number) {
    const users = {
      findById: vi.fn().mockResolvedValue({ id: 'user-id', isActive: true, passwordVersion: userVersion }),
      findSafeByIdWithPermissions: vi.fn().mockResolvedValue({ id: 'user-id', permissionKeys: [] }),
    };
    const session = { _id: { toString: () => 'session-id' }, revokedAt: null, expiresAt: new Date(Date.now() + 60_000), passwordVersion: sessionVersion };
    const sessions = { findOne: vi.fn().mockReturnValue({ exec: async () => session }) };
    const config = { get: () => 'test-only-jwt-secret' };
    return { strategy: new JwtStrategy(config as never, users as never, sessions as never), users };
  }

  it('given a late-created session authenticated before password reset, when validating JWT, then reject even though revokedAt is empty', async () => {
    const { strategy, users } = setup(1, 0);
    await expect(strategy.validate({ sub: 'user-id', sid: 'session-id', email: 'user@example.test', passwordVersion: 0 })).rejects.toMatchObject({ status: 401, response: { code: 'SESSION_REVOKED' } });
    expect(users.findSafeByIdWithPermissions).not.toHaveBeenCalled();
  });

  it('given a token with an outdated credential version, when its session is current, then reject the token', async () => {
    const { strategy } = setup(2, 2);
    await expect(strategy.validate({ sub: 'user-id', sid: 'session-id', email: 'user@example.test', passwordVersion: 1 })).rejects.toMatchObject({ status: 401 });
  });

  it('given matching user/session/token credential versions, when validating JWT, then retain access', async () => {
    const { strategy } = setup(2, 2);
    await expect(strategy.validate({ sub: 'user-id', sid: 'session-id', email: 'user@example.test', passwordVersion: 2 })).resolves.toMatchObject({ id: 'user-id', sessionId: 'session-id' });
  });

  it('given legacy records and tokens with no version, when the password has not changed since rollout, then treat them as version zero', async () => {
    const { strategy } = setup();
    await expect(strategy.validate({ sub: 'user-id', sid: 'session-id', email: 'user@example.test' })).resolves.toMatchObject({ id: 'user-id' });
  });
});
