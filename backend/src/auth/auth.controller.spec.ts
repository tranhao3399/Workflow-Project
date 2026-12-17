import { HttpException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import type { Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import type { RequestWithContext } from '../common/http/request-context.interface.js';
import { AuthController } from './auth.controller.js';
import type { AuthService } from './auth.service.js';

function fixture() {
  const auth = {
    refresh: vi.fn(),
    getRefreshCookieName: () => 'workflow.refresh-token',
    getRefreshCookieSecure: () => false,
    getRefreshCookieSameSite: () => 'lax',
  };
  const response = { clearCookie: vi.fn(), cookie: vi.fn() };
  const controller = new AuthController(auth as unknown as AuthService, {} as never);
  const request = { headers: { cookie: 'workflow.refresh-token=original' } } as RequestWithContext;
  return { auth, response, controller, request };
}

describe('AuthController refresh cookie lifecycle', () => {
  it.each([new ServiceUnavailableException(), new HttpException('Rate limited', 429), new Error('Database unavailable')])(
    'given a temporary refresh error %s, when refreshing, then preserve the cookie for retry', async (error) => {
      const { auth, response, controller, request } = fixture();
      auth.refresh.mockRejectedValue(error);
      await expect(controller.refresh(request, response as unknown as Response)).rejects.toBe(error);
      expect(response.clearCookie).not.toHaveBeenCalled();
      expect(response.cookie).not.toHaveBeenCalled();
    },
  );

  it('given an invalid refresh session, when refreshing, then clear the rejected cookie', async () => {
    const { auth, response, controller, request } = fixture();
    auth.refresh.mockRejectedValue(new UnauthorizedException());
    await expect(controller.refresh(request, response as unknown as Response)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(response.clearCookie).toHaveBeenCalledWith('workflow.refresh-token', expect.objectContaining({ httpOnly: true, path: '/' }));
  });

  it('given a valid session, when refreshing, then rotate only the HttpOnly cookie and omit its token from JSON', async () => {
    const { auth, response, controller, request } = fixture();
    auth.refresh.mockResolvedValue({
      accessToken: 'access', accessTokenExpiresAt: new Date(Date.now() + 60000).toISOString(),
      sessionExpiresAt: new Date(Date.now() + 3600000).toISOString(), refreshToken: 'rotated', user: { id: 'user' },
    });
    const result = await controller.refresh(request, response as unknown as Response);
    expect(auth.refresh).toHaveBeenCalledWith(request, 'original');
    expect(response.cookie).toHaveBeenCalledWith('workflow.refresh-token', 'rotated', expect.objectContaining({ httpOnly: true, path: '/' }));
    expect(result.data).not.toHaveProperty('refreshToken');
    expect(response.clearCookie).not.toHaveBeenCalled();
  });
});
