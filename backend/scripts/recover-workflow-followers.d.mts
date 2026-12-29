import type { Connection } from 'mongoose';

export function recoverWorkflowFollowers(db: NonNullable<Connection['db']>, options?: { apply?: boolean }): Promise<{
  scanned: number;
  verified: number;
  missingRelations: number;
  added: number;
  existing: number;
  unverified: number;
}>;
