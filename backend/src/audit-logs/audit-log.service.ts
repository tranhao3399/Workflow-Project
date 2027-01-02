import { BadRequestException, Injectable, Logger, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { randomUUID } from 'node:crypto';
import { ClientSession, Model, Types } from 'mongoose';
import type { QueryFilter } from 'mongoose';
import type { RequestWithContext } from '../common/http/request-context.interface.js';
import { extractClientIp } from '../common/http/request-ip.js';
import { createPaginationMetadata } from '../common/http/pagination.js';
import { escapeRegExp } from '../common/text/escape-reg-exp.js';
import { Request } from '../requests/schemas/request.schema.js';
import type { SafeUser } from '../users/users.service.js';
import { ListAuditLogsDto } from './dto/list-audit-logs.dto.js';
import { ListAuditActorsDto } from './dto/list-audit-actors.dto.js';
import { DefinitionActivityQueryDto } from './dto/definition-activity-query.dto.js';
import { AuditOutcome } from './enums/audit-outcome.enum.js';
import { AuditReferenceService } from './audit-reference.service.js';
import { AuditActorSnapshotService } from './audit-actor-snapshot.service.js';
import { definitionAuditMetadataKeys } from './definition-audit-metadata.js';
import { recordedReferenceChanges } from './audit-history-identity.js';
import {
  AuditActor,
  AuditChangeSet,
  AuditLog,
  AuditResource,
} from './schemas/audit-log.schema.js';

const CHANGE_ALLOWLIST = new Set([
  'fullName',
  'email',
  'role',
  'department',
  'isActive',
  'status',
  'title',
  'formId',
  'workflowId',
  'assigneeId',
  'approverId',
  'submittedAt',
  'approvedAt',
  'rejectedAt',
  'amount',
  'moduleKey',
  'name',
  'group',
  'sortOrder',
  'isEnabled',
  'visibleToRoles',
  'groupKey',
  'requiredPermission',
  'employeeCode',
  'workEmail',
  'position',
  'positions',
  'phone',
  'address',
  'dateOfBirth',
  'gender',
  'citizenId',
  'hiredAt',
  'annualLeaveDays',
  'workUnitId',
  'managerId',
  'userId',
  'employeeId',
  'roles',
  'roleIds',
  'lastLoginAt',
  'code',
  'parentId',
  'managerEmployeeId',
  'departmentId',
  'positionId',
  'permissions',
  'permissionKeys',
  'isSystem',
  'employmentType',
  'avatarUpdated',
  'avatarRemoved',
  'version',
  'requestNo',
  'stepKey',
  'stepRunNo',
  'approvalMode',
  'fileName',
  'mimeType',
  'sizeBytes',
  'unitType',
  'key',
  'groupId',
  'formDefinitionId',
  'workflowDefinitionId',
]);

const BLOCKED_KEY_PATTERN = /password|secret|token|otp|jwt|authorization|cookie|binary|filedata|formdata|storagekey|internalpath|absolutepath|credential|privatekey|apikey|webhookurl/i;
const MAX_VALUE_DEPTH = 12;
const RESOURCE_CHANGE_ALLOWLIST: Readonly<Record<string, ReadonlySet<string>>> = {
  FORM_GROUP: new Set(['description']),
  FORM_DEFINITION: new Set(['description', 'fields', 'settings', 'category']),
  WORKFLOW_DEFINITION: new Set(['description', 'steps', 'startStepKey']),
  USER: new Set(['emailNotifications', 'workspace']),
};

export interface AuditLogEvent {
  action: string;
  description?: string;
  resource: AuditResource;
  outcome: AuditOutcome;
  changes?: AuditChangeSet;
  metadata?: Record<string, unknown>;
}

export interface AuditActorOption {
  id: string;
  fullName?: string;
  employeeCode?: string;
  email?: string;
}

@Injectable()
export class AuditLogService {
  private readonly logger = new Logger(AuditLogService.name);

  constructor(
    @InjectModel(AuditLog.name) private readonly auditLogModel: Model<AuditLog>,
    @Optional() @InjectModel(Request.name) private readonly requestModel?: Model<Request>,
    @Optional() private readonly auditReferences?: AuditReferenceService,
    @Optional() private readonly actorSnapshots?: AuditActorSnapshotService,
  ) {}

  async record(
    request: RequestWithContext,
    event: AuditLogEvent,
    session?: ClientSession,
  ): Promise<void> {
    await this.write(request, request.user, event, session);
  }

  // Used by authentication flows before Passport has attached a JWT user to the request.
  async recordForResolvedActor(
    request: RequestWithContext,
    actor: SafeUser | undefined,
    event: AuditLogEvent,
    session?: ClientSession,
  ): Promise<void> {
    await this.write(request, actor, event, session);
  }

  async findDefinitionActivity(
    resourceType: 'FORM_DEFINITION' | 'WORKFLOW_DEFINITION',
    resourceId: string,
    query: DefinitionActivityQueryDto,
  ) {
    const isForm = resourceType === 'FORM_DEFINITION';
    const packageReferences: QueryFilter<AuditLog>[] = [
      { [`metadata.${isForm ? 'formDefinitionId' : 'workflowDefinitionId'}`]: resourceId },
      { [`changes.after.${isForm ? 'formId' : 'workflowId'}`]: resourceId },
    ];
    if (isForm) packageReferences.push({ 'resource.id': resourceId });
    const filter: QueryFilter<AuditLog> = {
      outcome: AuditOutcome.SUCCESS,
      $or: [
        { 'resource.type': resourceType, 'resource.id': resourceId },
        { 'resource.type': 'DEFINITION_PACKAGE', 'metadata.componentAuditsRecorded': { $ne: true }, $or: packageReferences },
      ],
    };
    return this.findScopedActivity(filter, query);
  }

  async findResourceActivity(resourceType: 'FORM_GROUP' | 'POSITION', resourceId: string, query: DefinitionActivityQueryDto) {
    return this.findScopedActivity({
      'resource.type': resourceType,
      'resource.id': resourceId,
      outcome: AuditOutcome.SUCCESS,
    }, query);
  }

  private async findScopedActivity(filter: QueryFilter<AuditLog>, query: DefinitionActivityQueryDto) {
    const [data, total] = await Promise.all([
      this.auditLogModel.find(filter)
        .select({
          occurredAt: 1, action: 1, description: 1, resource: 1, outcome: 1, changes: 1,
          'actor.userId': 1, 'actor.fullName': 1, 'actor.employeeCode': 1, 'actor.email': 1, 'actor.kind': 1,
          'metadata.changedDefinition': 1, 'metadata.changedSettings': 1,
          'metadata.changedGraph': 1, 'metadata.changedLayout': 1, 'metadata.changedDescription': 1,
          'metadata.changedFormDefinition': 1,
          'metadata.source': 1,
          ...Object.fromEntries(definitionAuditMetadataKeys.map((key) => [`metadata.${key}`, 1])),
        })
        .sort({ occurredAt: -1, _id: -1 })
        .skip((query.page - 1) * query.limit)
        .limit(query.limit)
        .lean().exec(),
      this.auditLogModel.countDocuments(filter).exec(),
    ]);
    return { data: data.map(log => ({ ...log, changes: recordedReferenceChanges(log.changes) })), pagination: createPaginationMetadata(query.page, query.limit, total) };
  }

  async findAll(query: ListAuditLogsDto) {
    const filter = this.listFilter(query);
    const result = query.focusId
      ? await this.auditLogModel.db.transaction(async (session) => {
          // Resolve position and read its full page from one snapshot so concurrent
          // audit inserts cannot move the target out of the returned page.
          const target = await this.auditLogModel.findOne({
            $and: [filter, { _id: new Types.ObjectId(query.focusId) }],
          }).select({ occurredAt: 1 }).session(session).lean().exec();
          const before = target ? await this.auditLogModel.countDocuments({
            $and: [filter, { $or: [
              { occurredAt: { $gt: target.occurredAt } },
              { occurredAt: target.occurredAt, _id: { $gt: target._id } },
            ] }],
          }).session(session).exec() : 0;
          const page = target ? Math.floor(before / query.limit) + 1 : query.page;
          return {
            ...await this.readPage(filter, { ...query, page }, session),
            focus: { id: query.focusId!, found: Boolean(target) },
          };
        }, { readConcern: { level: 'snapshot' } })
      : await this.readPage(filter, query);
    return { ...result, data: await this.enrichRequestMetadata(result.data) };
  }

  private listFilter(query: ListAuditLogsDto): QueryFilter<AuditLog> {
    const filter: QueryFilter<AuditLog> = {};
    filter.$nor = [{
      'context.method': 'POST',
      'context.path': { $in: ['/api/auth/refresh', '/auth/refresh'] },
    }];

    const conditions: QueryFilter<AuditLog>[] = [];

    if (query.search?.trim()) {
      const search = new RegExp(escapeRegExp(query.search.trim()), 'i');
      filter.$or = [
        { 'actor.fullName': search },
        { 'actor.employeeCode': search },
        { 'actor.email': search },
        { action: search },
        { description: search },
        { 'resource.code': search },
        { 'resource.name': search },
        { requestId: search },
      ];
    }
    if (query.actorType === 'SYSTEM') {
      filter['actor.userId'] = { $exists: false };
    } else if (query.actorId) {
      filter['actor.userId'] = query.actorId;
    }
    const moduleCondition = this.moduleFilter(query.module);
    if (moduleCondition) conditions.push(moduleCondition);
    const actionCondition = this.actionGroupFilter(query.actionGroup);
    if (actionCondition) conditions.push(actionCondition);
    if (query.action) filter.action = query.action.toUpperCase();
    if (query.resourceType) filter['resource.type'] = query.resourceType.toUpperCase();
    if (query.resourceId) filter['resource.id'] = query.resourceId;
    if (query.outcome) filter.outcome = query.outcome;
    if (query.startDate || query.endDate) {
      if (query.startDate && query.endDate && new Date(query.startDate) > new Date(query.endDate)) {
        throw new BadRequestException('Đến ngày phải lớn hơn hoặc bằng Từ ngày.');
      }
      filter.occurredAt = {};
      if (query.startDate) filter.occurredAt.$gte = new Date(query.startDate);
      if (query.endDate) filter.occurredAt.$lte = new Date(query.endDate);
    }
    if (conditions.length) filter.$and = conditions;

    return filter;
  }

  private async readPage(filter: QueryFilter<AuditLog>, query: ListAuditLogsDto, session?: ClientSession) {
    const skip = (query.page - 1) * query.limit;
    const records = this.auditLogModel.find(filter).sort({ occurredAt: -1, _id: -1 })
      .skip(skip).limit(query.limit).lean();
    const count = this.auditLogModel.countDocuments(filter);
    // Do not run parallel operations on a transaction session.
    const [data, total] = session
      ? [await records.session(session).exec(), await count.session(session).exec()] as const
      : await Promise.all([records.exec(), count.exec()]);
    return {
      data: data.map(log => ({ ...log, changes: recordedReferenceChanges(log.changes) })),
      pagination: createPaginationMetadata(query.page, query.limit, total),
    };
  }

  private async enrichRequestMetadata<T extends { metadata?: Record<string, unknown> }>(
    logs: T[],
  ): Promise<T[]> {
    if (!this.requestModel || logs.length === 0) return logs;
    const requestIdsToFetch = [...new Set(
      logs.flatMap((log) => {
        const requestId = typeof log.metadata?.requestId === 'string' ? log.metadata.requestId : undefined;
        const hasNo = typeof log.metadata?.requestNo === 'string' && log.metadata.requestNo.trim().length > 0;
        const hasTitle = typeof log.metadata?.requestTitle === 'string' && log.metadata.requestTitle.trim().length > 0;
        return requestId && (!hasNo || !hasTitle) && Types.ObjectId.isValid(requestId)
          ? [requestId]
          : [];
      }),
    )];
    if (!requestIdsToFetch.length) return logs;

    const requests = await this.requestModel
      .find({ _id: { $in: requestIdsToFetch.map((id) => new Types.ObjectId(id)) } })
      .select({ requestNo: 1, title: 1 })
      .lean()
      .exec();
    const requestById = new Map(
      requests.map((item) => [item._id.toString(), { requestNo: item.requestNo, requestTitle: item.title }]),
    );
    return logs.map((log) => {
      const requestId = typeof log.metadata?.requestId === 'string' ? log.metadata.requestId : undefined;
      const summary = requestId ? requestById.get(requestId) : undefined;
      if (!summary) return log;
      return {
        ...log,
        metadata: {
          ...log.metadata,
          requestNo: log.metadata?.requestNo ?? summary.requestNo,
          requestTitle: log.metadata?.requestTitle ?? summary.requestTitle,
        },
      };
    });
  }

  async findActorOptions(query: ListAuditActorsDto): Promise<AuditActorOption[]> {
    const actorMatch: Record<string, unknown> = {
      'actor.userId': { $exists: true, $nin: [null, ''] },
    };
    if (query.search?.trim()) {
      const search = new RegExp(escapeRegExp(query.search.trim()), 'i');
      actorMatch.$or = [
        { 'actor.fullName': search },
        { 'actor.employeeCode': search },
        { 'actor.email': search },
      ];
    }

    return this.auditLogModel.aggregate<AuditActorOption>([
      { $match: actorMatch },
      { $sort: { occurredAt: -1 } },
      {
        $group: {
          _id: '$actor.userId',
          fullName: { $first: '$actor.fullName' },
          employeeCode: { $first: '$actor.employeeCode' },
          email: { $first: '$actor.email' },
        },
      },
      { $sort: { fullName: 1, email: 1 } },
      { $limit: query.limit },
      {
        $project: {
          _id: 0,
          id: '$_id',
          fullName: 1,
          employeeCode: 1,
          email: 1,
        },
      },
    ]).exec();
  }

  private moduleFilter(module?: string): QueryFilter<AuditLog> | undefined {
    const resourceTypes: Record<string, string[]> = {
      AUTH_ACCOUNT: ['AUTH_SESSION', 'USER_SESSION', 'USER', 'ROLE'],
      EMPLOYEE: ['EMPLOYEE'],
      ORGANIZATION: ['DEPARTMENT'],
      JOB_TITLE: ['POSITION'],
      WORKSPACE: ['WORKSPACE_MODULE'],
      WORKFLOW_FORM: ['FORM_DEFINITION', 'FORM_GROUP', 'WORKFLOW_DEFINITION', 'DEFINITION_PACKAGE', 'REQUEST', 'APPROVAL_TASK', 'FILE'],
    };
    const types = module ? resourceTypes[module] : undefined;
    return types ? { 'resource.type': { $in: types } } : undefined;
  }

  private actionGroupFilter(actionGroup?: string): QueryFilter<AuditLog> | undefined {
    if (actionGroup === 'USER_CHANGES') {
      return {
        action: { $in: [
          'USER.CREATED', 'USER.UPDATED', 'USER.STATUS_CHANGED',
          'USER.EMPLOYEE_LINKED', 'USER.EMPLOYEE_UNLINKED',
          'USER.ROLES_ADDED', 'USER.ROLES_REMOVED',
          'USER.PASSWORD_CHANGED', 'USER.PASSWORD_RESET', 'AUTH.PASSWORD_RESET_SUCCEEDED',
        ] },
        outcome: AuditOutcome.SUCCESS,
      };
    }
    const patterns: Record<string, RegExp> = {
      LOGIN_LOGOUT: /^(?:USER|AUTH)\.(?:LOGIN|LOGOUT)/,
      CREATE: /\.(?:CREATED|CLONED|DUPLICATED)$/,
      UPDATE: /\.(?:UPDATED|STATUS_CHANGED|ACTIVATED|DEACTIVATED|GROUP_CHANGED|AVATAR_UPDATED|AVATAR_REMOVED|PASSWORD_CHANGED|PASSWORD_RESET_SUCCEEDED|EMPLOYEE_LINKED|EMPLOYEE_UNLINKED|ROLES_ADDED|ROLES_REMOVED|POSITIONS_ADDED|POSITION_ASSIGNED|POSITIONS_ASSIGNED|POSITIONS_APPLIED)$/,
      DELETE: /\.(?:DELETED|REMOVED|VOIDED)$/,
      APPROVAL: /\.(?:SUBMITTED|ASSIGNED|APPROVED|REJECTED|REVISION_REQUESTED|REASSIGNED|RESUBMITTED|AUTO_SKIPPED|COMPLETED)$/,
    };
    const pattern = actionGroup ? patterns[actionGroup] : undefined;
    return pattern ? { action: pattern } : undefined;
  }

  private async write(
    request: RequestWithContext,
    actor: SafeUser | undefined,
    event: AuditLogEvent,
    session?: ClientSession,
  ): Promise<void> {
    if (this.shouldSkipRequest(request)) return;
    const sanitizedChanges = this.sanitizeChanges(event.changes, event.resource.type.trim().toUpperCase(), event.resource.id);
    const document = {
      occurredAt: new Date(),
      requestId: request.requestId ?? randomUUID(),
      actor: this.resolveActor(actor, request),
      action: event.action.trim().toUpperCase(),
      description: event.description?.trim() || this.defaultDescription(event.action),
      resource: this.sanitizeResource(event.resource),
      outcome: event.outcome,
      changes: sanitizedChanges,
      metadata: this.sanitizeMetadata(event.metadata),
      context: {
        ipAddress: extractClientIp(request),
        userAgent: request.headers['user-agent']?.slice(0, 1000),
        method: request.method,
        path: request.originalUrl?.split('?')[0]?.slice(0, 500),
      },
    };
    try {
      if (this.actorSnapshots) document.actor = await this.actorSnapshots.capture(document.actor, session);
      if (sanitizedChanges && this.auditReferences) {
        document.changes = await this.auditReferences.snapshot(sanitizedChanges, session);
      }
      if (session) {
        await this.auditLogModel.create([document], { session });
      } else {
        await this.auditLogModel.create(document);
      }
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Unknown audit persistence error';
      this.logger.error(`Unable to persist audit log for ${event.action}: ${errorMessage}`);
      if (session) throw error;
    }
  }

  private shouldSkipRequest(request: RequestWithContext): boolean {
    const method = request.method?.toUpperCase();
    if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
      return true;
    }
    const path = request.originalUrl?.split('?')[0]?.replace(/\/+$/, '');
    return method === 'POST'
      && (path === '/api/auth/refresh' || path === '/auth/refresh');
  }

  private resolveActor(actor: SafeUser | undefined, request: RequestWithContext): AuditActor {
    return actor
      ? {
          kind: actor.id ? 'USER' : 'UNKNOWN',
          userId: actor.id,
          ...(actor.fullName?.trim() ? { fullName: actor.fullName.trim().slice(0, 160) } : {}),
          ...(actor.employeeCode ? { employeeCode: actor.employeeCode } : {}),
          email: actor.email,
          rolesAtTime: actor.roles?.length ? [...actor.roles] : actor.role ? [actor.role] : [],
        }
      : { kind: !request.method || request.method.toUpperCase() === 'SYSTEM' ? 'SYSTEM' : 'UNKNOWN', rolesAtTime: [] };
  }

  private sanitizeResource(resource: AuditResource): AuditResource {
    return {
      type: resource.type.trim().toUpperCase(),
      ...(resource.id ? { id: resource.id.trim() } : {}),
      ...(resource.code ? { code: resource.code.trim() } : {}),
      ...(resource.name ? { name: resource.name.trim() } : {}),
    };
  }

  private sanitizeChanges(changes?: AuditChangeSet, resourceType?: string, resourceId?: string): AuditChangeSet | undefined {
    if (!changes) return undefined;

    const before = this.sanitizeChangeSnapshot(changes.before, resourceType, resourceId);
    const after = this.sanitizeChangeSnapshot(changes.after, resourceType, resourceId);
    if (!before && !after) return undefined;

    return recordedReferenceChanges({ ...(before ? { before } : {}), ...(after ? { after } : {}), ...(changes.references ? { references: changes.references } : {}) }, false);
  }

  private sanitizeChangeSnapshot(snapshot?: Record<string, unknown>, resourceType?: string, resourceId?: string): Record<string, unknown> | undefined {
    if (!snapshot) return undefined;
    if (resourceType === 'WORKSPACE_MODULE' && resourceId === 'SYSTEM_SETTINGS') {
      return this.sanitizeSettingsSnapshot(snapshot);
    }

    const sanitized = Object.entries(snapshot).reduce<Record<string, unknown>>((result, [key, value]) => {
      const allowed = CHANGE_ALLOWLIST.has(key) || Boolean(resourceType && RESOURCE_CHANGE_ALLOWLIST[resourceType]?.has(key));
      if (!allowed || BLOCKED_KEY_PATTERN.test(key)) return result;
      const safeValue = this.sanitizeValue(value);
      if (safeValue !== undefined) result[key] = key === 'citizenId' && typeof safeValue === 'string' && safeValue
        ? `••••••••${safeValue.slice(-4)}` : safeValue;
      return result;
    }, {});

    return Object.keys(sanitized).length > 0 ? sanitized : undefined;
  }

  private sanitizeSettingsSnapshot(snapshot: Record<string, unknown>): Record<string, unknown> | undefined {
    // Explicit policy fields are safe; credentials and unknown nested keys are never copied.
    const fields: Record<string, readonly string[]> = {
      general: ['companyName', 'systemName', 'companyTagline', 'supportEmail', 'dateFormat'],
      security: ['minPasswordLength', 'requireUppercase', 'requireNumber', 'requireSpecialChar',
        'maxFailedLoginAttempts', 'lockoutDurationMinutes', 'sessionTtlHours'],
      email: ['enabled', 'smtpHost', 'smtpPort', 'smtpSecure', 'smtpUser', 'fromEmail', 'fromName'],
    };
    const sanitized: Record<string, unknown> = {};
    for (const [section, keys] of Object.entries(fields)) {
      const source = snapshot[section];
      if (!source || typeof source !== 'object' || Array.isArray(source)) continue;
      const values = source as Record<string, unknown>;
      const safe: Record<string, unknown> = {};
      for (const key of keys) {
        const value = values[key];
        if (typeof value === 'string') safe[key] = value.slice(0, 2000);
        else if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) safe[key] = value;
      }
      if (section === 'email' && values.events && typeof values.events === 'object') {
        const events = values.events as Record<string, unknown>;
        const safeEvents = Object.fromEntries(
          ['approvalAssigned', 'revisionRequested', 'decisionCompleted', 'slaOverdue']
            .filter((key) => typeof events[key] === 'boolean').map((key) => [key, events[key]]),
        );
        if (Object.keys(safeEvents).length) safe.events = safeEvents;
      }
      if (Object.keys(safe).length) sanitized[section] = safe;
    }
    return Object.keys(sanitized).length ? sanitized : undefined;
  }

  private sanitizeMetadata(metadata?: Record<string, unknown>): Record<string, unknown> | undefined {
    if (!metadata) return undefined;
    const sanitized = this.sanitizeObject(metadata, 0);
    if (Object.keys(sanitized).length === 0) return undefined;
    return JSON.stringify(sanitized).length <= 16_000 ? sanitized : { truncated: true };
  }

  private defaultDescription(action: string): string {
    const normalized = action.trim().toUpperCase();
    const [resource = 'Hệ thống', operation = 'UPDATED'] = normalized.split('.');
    const operationLabels: Record<string, string> = {
      CREATED: 'đã được tạo', UPDATED: 'đã được cập nhật', DELETED: 'đã được xóa',
      ACTIVATED: 'đã được kích hoạt', DEACTIVATED: 'đã ngưng hoạt động',
      LOGIN_FAILED: 'đăng nhập thất bại', LOGIN_SUCCEEDED: 'đăng nhập thành công',
    };
    return `${resource} ${operationLabels[operation] ?? operation.toLocaleLowerCase('vi-VN')}.`;
  }

  private sanitizeValue(value: unknown, depth = 0): unknown {
    if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      return value;
    }
    if (value instanceof Date) return value.toISOString();
    if (value instanceof Types.ObjectId) return value.toHexString();
    if (depth >= MAX_VALUE_DEPTH || this.isBinary(value)) return undefined;
    if (Array.isArray(value)) {
      return value
        .map((item) => this.sanitizeValue(item, depth + 1))
        .filter((item) => item !== undefined);
    }
    if (typeof value === 'object' && value && 'toObject' in value && typeof value.toObject === 'function') {
      return this.sanitizeValue(value.toObject(), depth);
    }
    if (typeof value === 'object') return this.sanitizeObject(value as Record<string, unknown>, depth + 1);
    return undefined;
  }

  private sanitizeObject(value: Record<string, unknown>, depth: number): Record<string, unknown> {
    return Object.entries(value).reduce<Record<string, unknown>>((result, [key, entryValue]) => {
      if (BLOCKED_KEY_PATTERN.test(key)) return result;
      if ((key === 'defaultValue' || key === 'value') && typeof value.key === 'string'
        && /password|secret|token|otp|citizen|cccd|cmnd/i.test(value.key)) {
        result[key] = '[Đã ẩn dữ liệu nhạy cảm]';
        return result;
      }
      const safeValue = this.sanitizeValue(entryValue, depth);
      if (safeValue !== undefined) result[key] = key === 'citizenId' && typeof safeValue === 'string' && safeValue
        ? `••••••••${safeValue.slice(-4)}` : safeValue;
      return result;
    }, {});
  }

  private isBinary(value: unknown): boolean {
    return Buffer.isBuffer(value)
      || value instanceof ArrayBuffer
      || ArrayBuffer.isView(value);
  }
}
