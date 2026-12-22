import type { AnyKeys, ClientSession, Connection, HydratedDocument, Model } from 'mongoose';
import { isMongoDuplicateKeyError } from './mongo-errors.js';

/** Serialize mutations of a graph or a cross-document invariant across API instances. */
export async function withSerializedTransaction<T>(
  connection: Connection | undefined,
  key: string | readonly string[],
  work: (session?: ClientSession) => Promise<T>,
): Promise<T> {
  // Model-only unit tests do not have a connection; Nest always injects it at runtime.
  if (!connection) return work();
  if (!connection.db) throw new Error('Database connection is not ready.');
  const keys = [...new Set(typeof key === 'string' ? [key] : key)].sort();
  const locks = connection.db.collection<{ _id: string; revision: number }>('mutation_locks');
  for (const lockKey of keys) {
    try {
      await locks.updateOne({ _id: lockKey }, { $setOnInsert: { revision: 0 } }, { upsert: true });
    } catch (error) {
      if (!isMongoDuplicateKeyError(error)) throw error;
    }
  }
  const session = await connection.startSession();
  try {
    return await session.withTransaction(async () => {
      // A real write on the same document forces a fresh snapshot on transaction retry.
      for (const lockKey of keys) {
        await locks.updateOne({ _id: lockKey }, { $inc: { revision: 1 } }, { session });
      }
      return work(session);
    });
  } finally {
    await session.endSession();
  }
}

export function queryWithSession<T extends { session: (session: ClientSession) => unknown }>(query: T, session?: ClientSession): T {
  if (session) query.session(session);
  return query;
}

export async function createWithSession<T>(model: Model<T>, data: AnyKeys<T>, session?: ClientSession): Promise<HydratedDocument<T>> {
  if (session) {
    const document = new model(data);
    return await document.save({ session }) as HydratedDocument<T>;
  }
  return await model.create(data) as HydratedDocument<T>;
}
