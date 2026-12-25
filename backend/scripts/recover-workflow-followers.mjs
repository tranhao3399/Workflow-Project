import mongoose from 'mongoose';
import { pathToFileURL } from 'node:url';

/** Recover only persisted SEND_NOTIFICATION executions, never ordinary notification recipients. */
export async function recoverWorkflowFollowers(database, { apply = false } = {}) {
  const counts = { scanned: 0, verified: 0, missingRelations: 0, added: 0, existing: 0, unverified: 0 };
  const seen = new Set();
  const cursor = database.collection('notifications').find({ type: 'WORKFLOW', 'resource.type': 'REQUEST', 'data.actionType': 'SEND_NOTIFICATION' }, {
    projection: { recipientUserId: 1, resource: 1, data: 1, dedupeKey: 1 },
  });
  for await (const notification of cursor) {
    counts.scanned++;
    const requestId = String(notification.data?.requestId ?? '');
    const recipientId = String(notification.recipientUserId ?? '');
    const stepKey = notification.data?.stepKey;
    const run = notification.data?.stepRunNo;
    if (!mongoose.isObjectIdOrHexString(requestId) || !mongoose.isObjectIdOrHexString(recipientId)
      || String(notification.resource?.id) !== requestId || typeof stepKey !== 'string' || !Number.isInteger(run) || run < 1
      || notification.dedupeKey !== `REQUEST:${requestId}:STEP:${stepKey}:RUN:${run}:ACTION_NOTIFICATION`) {
      counts.unverified++; continue;
    }
    const requestObjectId = new mongoose.Types.ObjectId(requestId);
    const recipientObjectId = new mongoose.Types.ObjectId(recipientId);
    const request = await database.collection('requests').findOne({ _id: requestObjectId, status: { $ne: 'DRAFT' } }, {
      projection: { workflowSnapshot: 1, notifiedUserIds: 1 },
    });
    const step = request?.workflowSnapshot?.steps?.find(item => item.stepKey === stepKey);
    if (!request || step?.type !== 'ACTION' || step.actionConfig?.actionType !== 'SEND_NOTIFICATION') { counts.unverified++; continue; }
    const execution = await database.collection('approval_histories').findOne({
      requestId: requestObjectId, stepKey, stepRunNo: run, action: 'ACTION_EXECUTED', 'metadata.actionType': 'SEND_NOTIFICATION',
    }, { projection: { _id: 1 } });
    if (!execution || !await database.collection('users').findOne({ _id: recipientObjectId }, { projection: { _id: 1 } })) { counts.unverified++; continue; }
    const key = `${requestId}:${recipientId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    counts.verified++;
    if (request.notifiedUserIds?.some(id => String(id) === recipientId)) { counts.existing++; continue; }
    counts.missingRelations++;
    if (apply) {
      const result = await database.collection('requests').updateOne({ _id: requestObjectId, status: { $ne: 'DRAFT' } }, {
        $addToSet: { notifiedUserIds: recipientObjectId },
      });
      counts.added += result.modifiedCount;
    }
  }
  return { mode: apply ? 'apply' : 'dry-run', ...counts };
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required.');
  try {
    await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
    console.log(JSON.stringify(await recoverWorkflowFollowers(mongoose.connection.db, { apply: process.argv.includes('--apply') }), null, 2));
  } catch (error) {
    // A driver error can contain a connection URI; never print credentials from it.
    console.error('Workflow follower recovery failed. Verify database connectivity and run again.');
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
  }
}
