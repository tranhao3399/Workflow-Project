import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { ClientSession, Connection, Types } from 'mongoose';
import type { AuditActor } from './schemas/audit-log.schema.js';

/** Fill incomplete authenticated identities at write time, never from the affected resource. */
@Injectable()
export class AuditActorSnapshotService {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  async capture(actor: AuditActor, session?: ClientSession): Promise<AuditActor> {
    if (!actor.userId || !Types.ObjectId.isValid(actor.userId) || (actor.fullName && actor.employeeCode)) return actor;
    const user = await this.connection.collection('users').findOne({ _id: new Types.ObjectId(actor.userId) }, {
      session, projection: { displayName: 1, email: 1, employeeId: 1 },
    });
    if (!user) return actor;
    const employee = user.employeeId ? await this.connection.collection('employees').findOne({ _id: user.employeeId }, {
      session, projection: { fullName: 1, employeeCode: 1 },
    }) : null;
    const name = actor.fullName || employee?.fullName || user.displayName || user.email;
    const code = actor.employeeCode || employee?.employeeCode;
    return {
      ...actor,
      ...(typeof name === 'string' && name.trim() ? { fullName: name.trim().slice(0, 160) } : {}),
      ...(typeof code === 'string' && code.trim() ? { employeeCode: code.trim().slice(0, 64) } : {}),
      ...(actor.email ? {} : typeof user.email === 'string' ? { email: user.email.slice(0, 255) } : {}),
    };
  }
}
