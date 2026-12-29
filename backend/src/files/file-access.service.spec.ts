import { Types } from 'mongoose';
import { describe, expect, it, vi } from 'vitest';
import { FileAccessService } from './file-access.service.js';

function setup(status: 'DRAFT' | 'IN_PROGRESS' = 'DRAFT') {
  const request = { _id: new Types.ObjectId(), requesterUserId: new Types.ObjectId(), status };
  const query = { select: vi.fn().mockReturnThis(), lean: vi.fn().mockReturnThis(), exec: vi.fn().mockResolvedValue(request) };
  const tasks = { exists: vi.fn().mockResolvedValue(true) };
  const scope = { canAccessRequest: vi.fn().mockResolvedValue(true) };
  const service = new FileAccessService({ findById: vi.fn().mockReturnValue(query) } as never, tasks as never, scope as never);
  return { service, request, tasks, scope, file: { ownerType: 'REQUEST' as const, ownerId: request._id } };
}

describe('FileAccessService draft privacy', () => {
  it.each<[string[]]>([[[]], [['REQUESTS.VIEW_ALL']]])('given a manager or global reader %j, when reading another employee draft attachment, then return 403', async (permissions) => {
    const { service, file, tasks, scope } = setup();
    await expect(service.requireFileReadAccess(file, new Types.ObjectId().toString(), permissions)).rejects.toMatchObject({ status: 403 });
    expect(tasks.exists).not.toHaveBeenCalled();
    expect(scope.canAccessRequest).not.toHaveBeenCalled();
  });

  it('given the draft creator, when reading their attachment, then allow access', async () => {
    const { service, file, request } = setup();
    await expect(service.requireFileReadAccess(file, request.requesterUserId.toString(), [])).resolves.toBe(request);
  });

  it('given a scoped manager, when reading a submitted attachment, then retain scope access', async () => {
    const { service, file, request, scope } = setup('IN_PROGRESS');
    await expect(service.requireFileReadAccess(file, new Types.ObjectId().toString(), [])).resolves.toBe(request);
    expect(scope.canAccessRequest).toHaveBeenCalledOnce();
  });
});
