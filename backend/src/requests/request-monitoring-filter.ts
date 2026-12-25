import { Types, type QueryFilter } from 'mongoose';
import type { Request } from './schemas/request.schema.js';

/** A workflow notification grants access to these requests, never to the organization. */
export function withWorkflowFollowers(userId: string, organizationFilter: QueryFilter<Request>): QueryFilter<Request> {
  return { $or: [organizationFilter, { notifiedUserIds: new Types.ObjectId(userId), status: { $ne: 'DRAFT' } }] };
}
