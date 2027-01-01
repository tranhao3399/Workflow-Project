import { queryWithSession, withSerializedTransaction } from '../common/database/serialized-transaction.js';
import { ConflictException, Injectable, NotFoundException, UnauthorizedException, Optional } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Model, Types, type ClientSession, type Connection } from 'mongoose';
import { AuditLogService } from '../audit-logs/audit-log.service.js';
import { DefinitionActivityQueryDto } from '../audit-logs/dto/definition-activity-query.dto.js';
import { AuditOutcome } from '../audit-logs/enums/audit-outcome.enum.js';
import { isMongoDuplicateField, isMongoDuplicateKeyError, type MongoDuplicateKeyError } from '../common/database/mongo-errors.js';
import type { RequestWithContext } from '../common/http/request-context.interface.js';
import { createPaginationMetadata } from '../common/http/pagination.js';
import { CreateFormGroupDto, ListFormGroupFormsDto, UpdateFormGroupDto } from './dto/form-group.dto.js';
import { FormDefinition } from './schemas/form-definition.schema.js';
import { FormGroup, type FormGroupDocument } from './schemas/form-group.schema.js';

type StoredFormGroup = FormGroup & { _id: Types.ObjectId };

@Injectable()
export class FormGroupsService {
  constructor(
    @InjectModel(FormGroup.name) private readonly groups: Model<FormGroup>,
    @InjectModel(FormDefinition.name) private readonly forms: Model<FormDefinition>,
    private readonly auditLogs: AuditLogService,
    @Optional() @InjectConnection() private readonly connection?: Connection,
  ) {}

  async findAll() {
    const [groups, counts] = await Promise.all([
      this.groups.find().sort({ sortOrder: 1, name: 1, _id: 1 }).lean().exec(),
      this.forms.aggregate<{ _id: Types.ObjectId; formCount: number }>([
        { $match: { groupId: { $type: 'objectId' } } },
        { $group: { _id: { groupId: '$groupId', code: '$code' } } },
        { $group: { _id: '$_id.groupId', formCount: { $sum: 1 } } },
      ]).exec(),
    ]);
    const countByGroup = new Map(counts.map((item) => [item._id.toString(), item.formCount]));
    return groups.map((group) => this.toResponse(group as StoredFormGroup, countByGroup.get(group._id.toString()) ?? 0));
  }

  async findOne(id: string) {
    const group = await this.groups.findById(id).lean().exec();
    if (!group) throw new NotFoundException('Không tìm thấy nhóm biểu mẫu.');
    const formCount = (await this.forms.distinct('code', { groupId: group._id })).length;
    return this.toResponse(group as StoredFormGroup, formCount);
  }

  async activity(id: string, query: DefinitionActivityQueryDto) {
    if (!await this.groups.exists({ _id: id })) throw new NotFoundException('Không tìm thấy nhóm biểu mẫu.');
    return this.auditLogs.findResourceActivity('FORM_GROUP', id, query);
  }

  async findForms(id: string, query: ListFormGroupFormsDto) {
    if (!await this.groups.exists({ _id: id })) throw new NotFoundException('Không tìm thấy nhóm biểu mẫu.');
    type FormSummary = Pick<FormDefinition, 'code' | 'name' | 'version' | 'status'> & { _id: Types.ObjectId };
    const [result] = await this.forms.aggregate<{ items: FormSummary[]; counts: { total: number }[] }>([
      { $match: { groupId: new Types.ObjectId(id) } },
      // Select the newest version before pagination so a form is counted and shown once.
      { $sort: { code: 1, version: -1, _id: -1 } },
      { $group: {
        _id: '$code',
        formId: { $first: '$_id' },
        name: { $first: '$name' },
        version: { $first: '$version' },
        status: { $first: '$status' },
      } },
      { $facet: {
        items: [
          { $sort: { _id: 1 } },
          { $skip: (query.page - 1) * query.limit },
          { $limit: query.limit },
          { $project: { _id: '$formId', code: '$_id', name: 1, version: 1, status: 1 } },
        ],
        counts: [{ $count: 'total' }],
      } },
    ]).exec();
    return {
      data: (result?.items ?? []).map(({ _id, ...item }) => ({ id: _id.toString(), ...item })),
      pagination: createPaginationMetadata(query.page, query.limit, result?.counts[0]?.total ?? 0),
    };
  }

  async create(request: RequestWithContext, input: CreateFormGroupDto) {
    const code = input.code.trim().toUpperCase();
    const name = input.name.trim();
    try {
      const group = await this.groups.create({
        code,
        name,
        nameNormalized: this.normalizeName(name),
        description: input.description?.trim(),
        isActive: input.isActive ?? true,
        sortOrder: input.sortOrder ?? 0,
        createdBy: this.actorId(request),
        updatedBy: this.actorId(request),
      });
      await this.record(request, 'FORM_GROUP.CREATED', 'Đã tạo nhóm biểu mẫu.', group, undefined, this.auditView(group));
      return this.toResponse(group, 0);
    } catch (error) {
      if (isMongoDuplicateKeyError(error)) throw this.duplicateGroup(error);
      throw error;
    }
  }

  async update(request: RequestWithContext, id: string, input: UpdateFormGroupDto) {
    return withSerializedTransaction(this.connection, 'FORM_CATALOG', async (session) => {
      const current = await queryWithSession(this.groups.findById(id), session).exec();
      if (!current) throw new NotFoundException('Không tìm thấy nhóm biểu mẫu.');
      const before = this.auditView(current);
      if (input.code !== undefined) current.code = input.code.trim().toUpperCase();
      if (input.name !== undefined) {
        current.name = input.name.trim();
        current.nameNormalized = this.normalizeName(input.name);
      }
      if (input.description !== undefined) current.description = input.description.trim();
      if (input.isActive !== undefined) current.isActive = input.isActive;
      if (input.sortOrder !== undefined) current.sortOrder = input.sortOrder;
      current.updatedBy = this.actorId(request);
      try {
        await current.save(session ? { session } : undefined);
      } catch (error) {
        if (isMongoDuplicateKeyError(error)) throw this.duplicateGroup(error);
        throw error;
      }
      const formCount = (await queryWithSession(this.forms.distinct('code', { groupId: current._id }), session)).length;
      await this.record(request, 'FORM_GROUP.UPDATED', 'Đã cập nhật nhóm biểu mẫu.', current, before, this.auditView(current), session);
      return this.toResponse(current, formCount);
        });
  }

  async remove(request: RequestWithContext, id: string): Promise<{ id: string }> {
    return withSerializedTransaction(this.connection, 'FORM_CATALOG', async (session) => {
      const group = await queryWithSession(this.groups.findById(id), session).exec();
      if (!group) throw new NotFoundException('Không tìm thấy nhóm biểu mẫu.');
      await this.ensureNoAssignedForms(group._id, session);
      await queryWithSession(this.groups.deleteOne({ _id: group._id }), session).exec();
      await this.record(request, 'FORM_GROUP.DELETED', 'Đã xóa nhóm biểu mẫu.', group, this.auditView(group), undefined, session);
      return { id };
        });
  }

  private async ensureNoAssignedForms(groupId: Types.ObjectId, session?: ClientSession): Promise<void> {
    if (await queryWithSession(this.forms.exists({ groupId }), session)) {
      throw new ConflictException('Không thể xóa nhóm đang có biểu mẫu.');
    }
  }

  async requireAssignable(groupId: string, session?: ClientSession): Promise<Types.ObjectId> {
    const group = await queryWithSession(this.groups.findOne({ _id: groupId, isActive: true }), session).select({ _id: 1 }).lean().exec();
    if (!group) {
      throw new ConflictException({
        field: 'groupId',
        message: 'Nhóm biểu mẫu không tồn tại hoặc đang ngưng hoạt động.',
      });
    }
    return group._id;
  }

  private toResponse(group: StoredFormGroup | FormGroupDocument, formCount: number) {
    return {
      id: group._id.toString(),
      code: group.code,
      name: group.name,
      ...(group.description ? { description: group.description } : {}),
      isActive: group.isActive,
      sortOrder: group.sortOrder,
      formCount,
      createdAt: group.createdAt,
      updatedAt: group.updatedAt,
    };
  }

  private normalizeName(name: string): string {
    return name.trim().replace(/\s+/g, ' ').toLocaleLowerCase('vi');
  }

  private actorId(request: RequestWithContext): Types.ObjectId {
    const id = request.user?.id;
    if (!id || !Types.ObjectId.isValid(id)) throw new UnauthorizedException('Không thể xác định người dùng hiện tại.');
    return new Types.ObjectId(id);
  }

  private duplicateGroup(error: MongoDuplicateKeyError): ConflictException {
    if (isMongoDuplicateField(error, 'nameNormalized')) {
      return new ConflictException({ field: 'name', message: 'Tên nhóm biểu mẫu trùng theo ràng buộc tên hiện tại.' });
    }
    return new ConflictException({ field: 'code', message: 'Mã nhóm biểu mẫu đã tồn tại.' });
  }

  private auditView(group: FormGroupDocument): Record<string, unknown> {
    return {
      code: group.code,
      name: group.name,
      description: group.description,
      isActive: group.isActive,
      sortOrder: group.sortOrder,
    };
  }

  private async record(
    request: RequestWithContext,
    action: string,
    description: string,
    group: FormGroupDocument,
    before?: Record<string, unknown>,
    after?: Record<string, unknown>,
    session?: ClientSession,
  ): Promise<void> {
    await this.auditLogs.record(request, {
      action,
      description,
      outcome: AuditOutcome.SUCCESS,
      resource: { type: 'FORM_GROUP', id: group._id.toString(), code: group.code, name: group.name },
      changes: before || after ? { before, after } : undefined,
    }, session);
  }
}
