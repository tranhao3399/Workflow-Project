import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  Injectable,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { ClientSession, Connection, Model, Types } from 'mongoose';
import { AuditLogService } from '../audit-logs/audit-log.service.js';
import { AuditOutcome } from '../audit-logs/enums/audit-outcome.enum.js';
import { isMongoDuplicateKeyError } from '../common/database/mongo-errors.js';
import type { RequestWithContext } from '../common/http/request-context.interface.js';
import { DynamicFormValidatorService } from '../form-definitions/dynamic-form-validator.service.js';
import { withoutRetiredFormSettings } from '../form-definitions/retired-form-settings.js';
import {
  FormDefinition,
  type FormDefinitionDocument,
  type DefinitionStatus,
} from '../form-definitions/schemas/form-definition.schema.js';
import {
  WorkflowDefinition,
  type WorkflowDefinitionDocument,
} from '../workflow-definitions/schemas/workflow-definition.schema.js';
import {
  DefinitionPackageDto,
  type DefinitionPackagePublishMode,
  PublishDefinitionPackageDto,
} from './dto/definition-package.dto.js';
import { WorkflowGraphValidatorService } from '../workflow-definitions/workflow-graph-validator.service.js';
import { BpmnWorkflowCompilerService } from '../workflow-definitions/bpmn-workflow-compiler.service.js';
import { removeRetiredBpmnAttributes } from '../workflow-definitions/retired-workflow-metadata.js';
import { WorkflowDefinitionsService } from '../workflow-definitions/workflow-definitions.service.js';

import { withSerializedTransaction } from '../common/database/serialized-transaction.js';
import { definitionBindingLock, definitionBindings, effectiveWorkflowId, workflowForForm } from './definition-binding.js';
import { compareWorkflowInputs } from './definition-compatibility.js';

type ArchivedVersions = { form?: FormDefinitionDocument; workflow?: WorkflowDefinitionDocument };

type PackageOperation = 'PUBLISH' | 'DEACTIVATE' | 'REACTIVATE' | 'ARCHIVE';

interface DefinitionPair {
  form: FormDefinitionDocument;
  workflow: WorkflowDefinitionDocument;
}

interface PublishAuditContext {
  mode: DefinitionPackagePublishMode;
  previousFormVersion?: number;
  previousWorkflowVersion?: number;
  previousFormId?: string;
  previousWorkflowId?: string;
}

@Injectable()
export class DefinitionPublishingService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(FormDefinition.name) private readonly forms: Model<FormDefinition>,
    @InjectModel(WorkflowDefinition.name) private readonly workflows: Model<WorkflowDefinition>,
    private readonly formValidator: DynamicFormValidatorService,
    private readonly bpmnCompiler: BpmnWorkflowCompilerService,
    private readonly workflowValidator: WorkflowGraphValidatorService,
    private readonly auditLogs: AuditLogService,
    @Optional() private readonly workflowDefinitions?: WorkflowDefinitionsService,
  ) {}

  async publish(request: RequestWithContext, input: PublishDefinitionPackageDto) {
    const actorId = this.actorId(request);
    if (input.publishMode === 'FORM_ONLY') {
      this.requirePublishPermissions(request, 'FORM_ONLY');
      return this.runInTransaction('PUBLISH', (session) => this.publishFormOnly(request, input, actorId, session));
    }
    return this.runInTransaction('PUBLISH', async (session) => {
      const pair = await this.loadPair(input, session);
      const mode = this.resolvePublishMode(pair, input.publishMode);
      this.requirePublishPermissions(request, mode);
      if (input.expectedWorkflowRevision !== undefined && (pair.workflow.get('__v') ?? 0) !== input.expectedWorkflowRevision) {
        throw this.conflict('CONCURRENT_MODIFICATION', 'Quy trình vừa được cập nhật. Vui lòng tải lại trước khi phát hành.');
      }

      const now = new Date();
      this.formValidator.assertDefinitionValid(pair.form.fields, pair.form.settings);
      if (mode === 'FULL_PACKAGE') pair.form.settings = withoutRetiredFormSettings(pair.form.settings ?? {});
      this.prepareForPublish(pair, actorId, now, true, mode);
      await this.validateForPublish(pair, session, 'publish');
      const auditContext = mode === 'FULL_PACKAGE'
        ? await this.archivePublishedPackage(pair, actorId, session)
        : await this.archivePublishedWorkflow(pair, actorId, session);

      if (mode === 'FULL_PACKAGE') await pair.form.save({ session });
      await pair.workflow.save({ session });
      if (mode === 'WORKFLOW_ONLY' && await effectiveWorkflowId(this.workflows, pair.form._id, session)) {
        await this.saveBinding(pair, session);
      }
      if (auditContext.form) await this.recordVersionPublication(request, 'FORM', auditContext.form, 'PUBLISHED', pair.form, session);
      if (auditContext.workflow) await this.recordVersionPublication(request, 'WORKFLOW', auditContext.workflow, 'PUBLISHED', pair.workflow, session);
      if (mode === 'FULL_PACKAGE') await this.recordVersionPublication(request, 'FORM', pair.form, 'DRAFT', auditContext.form, session, { pair, mode });
      await this.recordVersionPublication(request, 'WORKFLOW', pair.workflow, 'DRAFT', auditContext.workflow, session, { pair, mode });
      await this.recordPackageAudit(request, pair, 'PUBLISH', 'DRAFT', session, {
        mode,
        previousFormVersion: mode === 'WORKFLOW_ONLY' ? pair.form.version : auditContext.form?.version,
        previousWorkflowVersion: auditContext.workflow?.version,
        previousFormId: (auditContext.form ?? pair.form)._id.toString(),
        previousWorkflowId: auditContext.workflow?._id.toString(),
      });
      return this.toResponse(pair, mode);
    });
  }

  async previewFormPublication(formId: string) {
    const form = await this.forms.findById(formId).exec();
    if (!form || form.status !== 'DRAFT') return null;
    const current = await this.currentPair(form);
    if (!current) return null;
    const requests = this.connection.db?.collection('requests');
    const hasDraftRequests = Boolean(await requests?.findOne(
      { formDefinitionId: current.form._id, status: 'DRAFT' }, { projection: { _id: 1 } },
    ));
    const describe = (item: FormDefinitionDocument | WorkflowDefinitionDocument) => ({
      id: item._id.toString(), name: item.name, version: item.version, revision: Number(item.get('__v') ?? 0),
    });
    return {
      form: describe(form), currentForm: describe(current.form), workflow: describe(current.workflow),
      hasDraftRequests, issues: this.compatibility(current.form, form, current.workflow),
    };
  }

  private async currentPair(form: FormDefinitionDocument, session?: ClientSession): Promise<DefinitionPair | undefined> {
    const query = this.forms.findOne({ code: form.code, status: 'PUBLISHED' });
    if (session) query.session(session);
    const current = await query.exec();
    if (!current) return;
    const workflow = await workflowForForm(this.workflows, current._id, 'PUBLISHED', session);
    if (workflow) return { form: current, workflow };
  }

  private compatibility(before: FormDefinitionDocument, form: FormDefinitionDocument, workflow: WorkflowDefinitionDocument) {
    const oldForm = before.toObject();
    const newForm = form.toObject();
    const stored = workflow.toObject();
    const options = { checkFormConditionValues: true };
    // SEND_NOTIFICATION uses literal message text and request metadata, not variables from the form.
    const formIssues = this.formValidator.validateDefinition(newForm.fields, newForm.settings);
    const compiled = this.bpmnCompiler.compile(stored.bpmnXml ?? '', newForm.fields, options);
    const graph = this.workflowValidator.validate(stored.startStepKey, stored.steps, newForm.fields, options);
    const dependencies = compareWorkflowInputs(oldForm, newForm, [...stored.steps, ...(compiled.compiled?.steps ?? [])]);
    const issues = [...dependencies, ...formIssues, ...compiled.errors, ...graph.errors];
    return [...new Map(issues.map((issue) => [issue.message, issue])).values()];
  }

  private async publishFormOnly(
    request: RequestWithContext, input: PublishDefinitionPackageDto, actorId: Types.ObjectId, session: ClientSession,
  ) {
    const form = await this.forms.findById(input.formDefinitionId).session(session).exec();
    if (!form) throw new NotFoundException('Không tìm thấy biểu mẫu.');
    const current = await this.currentPair(form, session);
    if (form.status !== 'DRAFT' || !current || !current.workflow._id.equals(input.workflowDefinitionId)
      || !current.form._id.equals(input.expectedCurrentFormId)
      || Number(form.get('__v') ?? 0) !== input.expectedFormRevision
      || Number(current.workflow.get('__v') ?? 0) !== input.expectedWorkflowRevision) {
      throw this.conflict('FORM_PUBLICATION_CHANGED', 'Biểu mẫu hoặc quy trình vừa thay đổi. Vui lòng kiểm tra lại trước khi phát hành.');
    }
    const issues = this.compatibility(current.form, form, current.workflow);
    if (issues.length) throw new BadRequestException({
      code: 'FORM_WORKFLOW_INCOMPATIBLE', message: issues[0].message, errors: issues,
    });

    current.form.status = 'ARCHIVED';
    current.form.updatedBy = actorId;
    await current.form.save({ session });
    form.status = 'PUBLISHED';
    form.publishedAt = new Date();
    form.publishedBy = actorId;
    form.updatedBy = actorId;
    form.settings = withoutRetiredFormSettings(form.settings ?? {});
    await form.save({ session });
    const workflow = current.workflow;
    const pair = { form, workflow };
    await this.saveBinding(pair, session);
    await this.recordVersionPublication(request, 'FORM', current.form, 'PUBLISHED', form, session);
    await this.recordVersionPublication(request, 'FORM', form, 'DRAFT', current.form, session, { pair, mode: 'FORM_ONLY' });
    await this.auditLogs.record(request, {
      action: 'WORKFLOW.REUSED',
      description: `Tiếp tục sử dụng quy trình phiên bản ${workflow.version} với biểu mẫu phiên bản ${form.version}.`,
      outcome: AuditOutcome.SUCCESS,
      resource: { type: 'WORKFLOW_DEFINITION', id: workflow._id.toString(), code: workflow.code, name: workflow.name },
      metadata: { previousFormId: current.form._id.toString(), formDefinitionId: form._id.toString(),
        previousFormName: current.form.name, previousFormVersion: current.form.version,
        formName: form.name, formVersion: form.version, workflowVersion: workflow.version },
    }, session);
    await this.recordPackageAudit(request, pair, 'PUBLISH', 'PUBLISHED', session, {
      mode: 'FORM_ONLY', previousFormVersion: current.form.version, previousWorkflowVersion: workflow.version,
      previousFormId: current.form._id.toString(), previousWorkflowId: workflow._id.toString(),
    });
    return this.toResponse(pair, 'FORM_ONLY');
  }

  private async saveBinding(pair: DefinitionPair, session: ClientSession) {
    const bindings = definitionBindings(this.forms);
    if (!bindings) throw new Error('Database connection is not ready.');
    await bindings.updateOne(
      { _id: pair.form._id }, { $set: { workflowDefinitionId: pair.workflow._id } }, { upsert: true, session },
    );
  }

  deactivate(request: RequestWithContext, input: DefinitionPackageDto) {
    const actorId = this.actorId(request);
    return this.runInTransaction('DEACTIVATE', async (session) => {
      const pair = await this.loadPair(input, session, true);
      this.requireNotArchived(pair);
      this.requirePairStatus(pair, 'PUBLISHED', 'Chỉ có thể ngưng hoạt động gói đang ở trạng thái PUBLISHED.');
      await this.saveStatus(pair, 'INACTIVE', actorId, session);
      await this.recordPackageAudit(request, pair, 'DEACTIVATE', 'PUBLISHED', session);
      return this.toResponse(pair);
    });
  }

  reactivate(request: RequestWithContext, input: DefinitionPackageDto) {
    const actorId = this.actorId(request);
    return this.runInTransaction('REACTIVATE', async (session) => {
      const pair = await this.loadPair(input, session, true);
      this.requireNotArchived(pair);
      this.requirePairStatus(pair, 'INACTIVE', 'Chỉ có thể kích hoạt lại gói đang ở trạng thái INACTIVE.');

      const currentForm = await this.forms
        .findOne({ code: pair.form.code, status: 'PUBLISHED', _id: { $ne: pair.form._id } })
        .session(session)
        .lean()
        .exec();
      const currentWorkflow = await this.workflows
        .findOne({ code: pair.workflow.code, status: 'PUBLISHED', _id: { $ne: pair.workflow._id } })
        .session(session)
        .lean()
        .exec();
      if (currentForm || currentWorkflow) {
        throw this.conflict(
          'DEFINITION_PACKAGE_REACTIVATION_CONFLICT',
          'Đã có phiên bản mới hơn đang được xuất bản. Không thể kích hoạt lại gói này.',
        );
      }

      const now = new Date();
      this.formValidator.assertDefinitionValid(pair.form.fields, pair.form.settings);
      this.prepareForPublish(pair, actorId, now, false);
      await this.validateForPublish(pair, session, 'reactivate');
      await pair.form.save({ session });
      await pair.workflow.save({ session });
      await this.recordPackageAudit(request, pair, 'REACTIVATE', 'INACTIVE', session);
      return this.toResponse(pair);
    });
  }

  archive(request: RequestWithContext, input: DefinitionPackageDto) {
    const actorId = this.actorId(request);
    return this.runInTransaction('ARCHIVE', async (session) => {
      const pair = await this.loadPair(input, session, true);
      this.requireNotArchived(pair);
      if (pair.form.status !== pair.workflow.status || !['PUBLISHED', 'INACTIVE'].includes(pair.form.status)) {
        throw this.conflict(
          'DEFINITION_PACKAGE_STATE_MISMATCH',
          'Chỉ có thể lưu trữ một gói Form–Workflow đồng bộ ở trạng thái PUBLISHED hoặc INACTIVE.',
        );
      }
      const previousStatus = pair.form.status;
      await this.saveStatus(pair, 'ARCHIVED', actorId, session);
      await this.recordPackageAudit(request, pair, 'ARCHIVE', previousStatus, session);
      return this.toResponse(pair);
    });
  }

  private async loadPair(input: DefinitionPackageDto, session: ClientSession, useEffective = false): Promise<DefinitionPair> {
    const form = await this.forms.findById(input.formDefinitionId).session(session).exec();
    if (!form) throw new NotFoundException('Không tìm thấy biểu mẫu.');
    const workflow = await this.workflows.findById(input.workflowDefinitionId).session(session).exec();
    if (!workflow) throw new NotFoundException('Không tìm thấy quy trình.');
    const effective = useEffective ? await effectiveWorkflowId(this.workflows, form._id, session) : undefined;
    if (!(effective ? workflow._id.equals(effective) : workflow.formDefinitionId.equals(form._id))) {
      throw this.conflict(
        'DEFINITION_PACKAGE_FORM_MISMATCH',
        'Biểu mẫu chưa có quy trình tương thích. Vui lòng cấu hình quy trình trước khi phát hành.',
      );
    }
    return { form, workflow };
  }

  private resolvePublishMode(
    pair: DefinitionPair,
    requestedMode?: DefinitionPackagePublishMode,
  ): DefinitionPackagePublishMode {
    const inferredMode = pair.form.status === 'DRAFT' && pair.workflow.status === 'DRAFT'
      ? 'FULL_PACKAGE'
      : pair.form.status === 'PUBLISHED' && pair.workflow.status === 'DRAFT'
        ? 'WORKFLOW_ONLY'
        : undefined;
    if (!inferredMode) {
      throw this.conflict(
        'DEFINITION_PACKAGE_STATE_MISMATCH',
        'Chỉ có thể phát hành quy trình nháp cùng biểu mẫu đang là bản nháp hoặc đã phát hành.',
      );
    }
    if (requestedMode && requestedMode !== inferredMode) {
      throw this.conflict(
        'DEFINITION_PACKAGE_MODE_MISMATCH',
        'Trạng thái phiên bản đã thay đổi. Vui lòng tải lại trước khi phát hành.',
      );
    }
    return inferredMode;
  }

  private requirePublishPermissions(request: RequestWithContext, mode: DefinitionPackagePublishMode): void {
    const permissions = new Set(request.effectivePermissionKeys ?? request.user?.permissionKeys ?? []);
    if (mode === 'FORM_ONLY') {
      if (!permissions.has('FORM_BUILDER.PUBLISH') || !permissions.has('WORKFLOW_BUILDER.VIEW')) {
        throw new ForbiddenException('Bạn cần quyền phát hành biểu mẫu và xem quy trình.');
      }
      return;
    }
    if (!permissions.has('WORKFLOW_BUILDER.PUBLISH')) {
      throw new ForbiddenException('Bạn không có quyền phát hành quy trình.');
    }
    if (mode === 'FULL_PACKAGE' && !permissions.has('FORM_BUILDER.PUBLISH')) {
      throw new ForbiddenException('Bạn cần quyền phát hành biểu mẫu để phát hành cùng quy trình.');
    }
  }

  private async archivePublishedPackage(
    pair: DefinitionPair,
    actorId: Types.ObjectId,
    session: ClientSession,
  ): Promise<ArchivedVersions> {
    const currentForm = await this.forms.findOne({
      code: pair.form.code,
      status: 'PUBLISHED',
      _id: { $ne: pair.form._id },
    }).session(session).exec();
    if (!currentForm) {
      const workflowWithSameCode = await this.workflows.findOne({
        code: pair.workflow.code,
        status: 'PUBLISHED',
        _id: { $ne: pair.workflow._id },
      }).session(session).lean().exec();
      if (workflowWithSameCode) {
        throw this.conflict(
          'DEFINITION_PACKAGE_CURRENT_PAIR_INCONSISTENT',
          'Workflow cùng lineage đang PUBLISHED nhưng không tìm thấy Form PUBLISHED tương ứng.',
        );
      }
      return {};
    }

    const currentWorkflow = await workflowForForm(this.workflows, currentForm._id, 'PUBLISHED', session);
    if (!currentWorkflow) {
      throw this.conflict(
        'DEFINITION_PACKAGE_CURRENT_PAIR_INCONSISTENT',
        'Biểu mẫu đang phát hành không có quy trình đang phát hành tương ứng.',
      );
    }
    this.requireSameWorkflowSeries(pair, currentWorkflow);
    const workflowWithSameCode = await this.workflows.findOne({
      code: pair.workflow.code,
      status: 'PUBLISHED',
      _id: { $nin: [pair.workflow._id, currentWorkflow._id] },
    }).session(session).lean().exec();
    if (workflowWithSameCode) {
      throw this.conflict(
        'DEFINITION_PACKAGE_CURRENT_PAIR_INCONSISTENT',
        'Mã Workflow đang PUBLISHED bị ràng buộc với một Form khác.',
      );
    }

    currentForm.status = 'ARCHIVED';
    currentForm.updatedBy = actorId;
    await currentForm.save({ session });
    currentWorkflow.status = 'ARCHIVED';
    currentWorkflow.updatedBy = actorId;
    await currentWorkflow.save({ session });
    return { form: currentForm, workflow: currentWorkflow };
  }

  private async archivePublishedWorkflow(
    pair: DefinitionPair,
    actorId: Types.ObjectId,
    session: ClientSession,
  ): Promise<ArchivedVersions> {
    const currentWorkflow = await workflowForForm(this.workflows, pair.form._id, 'PUBLISHED', session);
    if (!currentWorkflow) {
      throw this.conflict(
        'WORKFLOW_ONLY_CURRENT_WORKFLOW_NOT_FOUND',
        'Biểu mẫu chưa có quy trình đang phát hành để thay thế.',
      );
    }
    this.requireSameWorkflowSeries(pair, currentWorkflow);
    const workflowWithSameCode = await this.workflows.findOne({
      code: pair.workflow.code,
      status: 'PUBLISHED',
      _id: { $nin: [pair.workflow._id, currentWorkflow._id] },
    }).session(session).lean().exec();
    if (workflowWithSameCode) {
      throw this.conflict(
        'WORKFLOW_ONLY_CODE_CONFLICT',
        'Mã Workflow đang PUBLISHED thuộc một Form khác.',
      );
    }

    currentWorkflow.status = 'ARCHIVED';
    currentWorkflow.updatedBy = actorId;
    await currentWorkflow.save({ session });
    return { workflow: currentWorkflow };
  }

  private requireSameWorkflowSeries(pair: DefinitionPair, current: WorkflowDefinition): void {
    if (current.code !== pair.workflow.code) {
      throw this.conflict('DEFINITION_PACKAGE_WORKFLOW_SERIES_MISMATCH',
        'Biểu mẫu đang sử dụng một quy trình khác. Hãy tạo phiên bản mới từ quy trình đang phát hành.');
    }
  }

  private requirePairStatus(pair: DefinitionPair, status: DefinitionStatus, message: string): void {
    if (pair.form.status !== status || pair.workflow.status !== status) {
      throw this.conflict('DEFINITION_PACKAGE_STATE_MISMATCH', message);
    }
  }

  private requireNotArchived(pair: DefinitionPair): void {
    if (pair.form.status === 'ARCHIVED' || pair.workflow.status === 'ARCHIVED') {
      throw this.conflict(
        'DEFINITION_PACKAGE_ARCHIVED',
        'Gói Form–Workflow đã được lưu trữ và không thể thay đổi trạng thái.',
      );
    }
  }

  private prepareForPublish(
    pair: DefinitionPair,
    actorId: Types.ObjectId,
    now: Date,
    resetPublication = true,
    mode: DefinitionPackagePublishMode = 'FULL_PACKAGE',
  ): void {
    if (mode === 'FULL_PACKAGE') {
      pair.form.status = 'PUBLISHED';
      pair.form.updatedBy = actorId;
      pair.form.publishedBy = resetPublication || !pair.form.publishedBy ? actorId : pair.form.publishedBy;
      pair.form.publishedAt = resetPublication || !pair.form.publishedAt ? now : pair.form.publishedAt;
    }
    pair.workflow.status = 'PUBLISHED';
    pair.workflow.updatedBy = actorId;
    pair.workflow.publishedBy = resetPublication || !pair.workflow.publishedBy ? actorId : pair.workflow.publishedBy;
    pair.workflow.publishedAt = resetPublication || !pair.workflow.publishedAt ? now : pair.workflow.publishedAt;
  }

  private async validateForPublish(pair: DefinitionPair, session: ClientSession, action: 'publish' | 'reactivate'): Promise<void> {
    try {
      const compiled = this.bpmnCompiler.compileOrThrow(pair.workflow.bpmnXml ?? '', pair.form.fields,
        action === 'publish' ? { legacyRequesterDepartmentScope: 'deny', checkFormConditionValues: true } : undefined);
      if (action === 'publish') {
        pair.workflow.startStepKey = compiled.startStepKey;
        pair.workflow.steps = compiled.steps;
        pair.workflow.bpmnXml = removeRetiredBpmnAttributes(pair.workflow.bpmnXml ?? '');
      }
      const graphValidation = this.workflowValidator.validate(compiled.startStepKey, compiled.steps, pair.form.fields);
      if (!graphValidation.valid) {
        throw new BadRequestException({
          code: 'WORKFLOW_INVALID',
          message: graphValidation.errors[0]?.message ?? 'Cấu hình Workflow không hợp lệ.',
          field: graphValidation.errors[0]?.path,
          errors: graphValidation.errors,
        });
      }
      await this.workflowDefinitions?.assertApprovalStepAssigneesAuthorized(compiled.steps, session);
      await this.workflowDefinitions?.assertNotificationRecipientsValid(compiled.steps, session);
      await pair.form.validate();
      await pair.workflow.validate();
    } catch (error) {
      if (error instanceof BadRequestException) throw error;
      const message = error instanceof Error ? error.message : 'Cấu hình gói định nghĩa không hợp lệ.';
      throw new BadRequestException({ code: 'DEFINITION_PACKAGE_VALIDATION_FAILED', message });
    }
  }

  private async saveStatus(
    pair: DefinitionPair,
    status: DefinitionStatus,
    actorId: Types.ObjectId,
    session: ClientSession,
  ): Promise<void> {
    pair.form.status = status;
    pair.form.updatedBy = actorId;
    await pair.form.save({ session });
    pair.workflow.status = status;
    pair.workflow.updatedBy = actorId;
    await pair.workflow.save({ session });
  }

  private async runInTransaction<T>(operation: PackageOperation, work: (session: ClientSession) => Promise<T>): Promise<T> {
    try {
      const result = await withSerializedTransaction(this.connection, definitionBindingLock, (session) => work(session!));
      if (result === undefined) {
        throw this.conflict('DEFINITION_PACKAGE_TRANSACTION_ABORTED', 'Thao tác gói định nghĩa đã bị hủy.');
      }
      return result;
    } catch (error) {
      if (error instanceof HttpException) throw error;
      if (isMongoDuplicateKeyError(error) || this.isConcurrentTransactionError(error)) {
        throw this.conflict(
          `DEFINITION_PACKAGE_CONCURRENT_${operation}`,
          'Gói định nghĩa vừa được thay đổi bởi một thao tác khác. Vui lòng tải lại dữ liệu và thử lại.',
        );
      }
      throw error;
    }
  }

  private async recordVersionPublication(
    request: RequestWithContext,
    kind: 'FORM' | 'WORKFLOW',
    version: FormDefinitionDocument | WorkflowDefinitionDocument,
    before: 'DRAFT' | 'PUBLISHED',
    related: FormDefinitionDocument | WorkflowDefinitionDocument | undefined,
    session: ClientSession,
    publication?: { pair: DefinitionPair; mode: DefinitionPackagePublishMode },
  ): Promise<void> {
    const publishing = before === 'DRAFT';
    const noun = kind === 'FORM' ? 'biểu mẫu' : 'quy trình';
    await this.auditLogs.record(request, {
      action: `${kind}.${publishing ? 'PUBLISHED' : 'ARCHIVED'}`,
      description: `Đã ${publishing ? 'phát hành' : 'lưu trữ'} ${noun} phiên bản ${version.version}.`,
      outcome: AuditOutcome.SUCCESS,
      resource: { type: `${kind}_DEFINITION`, id: String(version._id), code: version.code, name: version.name },
      changes: { before: { status: before }, after: { status: version.status } },
      metadata: {
        sourceVersion: publishing ? related?.version : version.version,
        targetVersion: publishing ? version.version : related?.version,
        ...(publication ? { ...this.publicationMetadata(publication.pair), publishMode: publication.mode } : {}),
      },
    }, session);
  }

  private publicationMetadata(pair: DefinitionPair) {
    return {
      formName: pair.form.name,
      formVersion: pair.form.version,
      workflowName: pair.workflow.name,
      workflowVersion: pair.workflow.version,
    };
  }

  private async recordPackageAudit(
    request: RequestWithContext,
    pair: DefinitionPair,
    operation: PackageOperation,
    previousStatus: DefinitionStatus,
    session: ClientSession,
    publishContext?: PublishAuditContext,
  ): Promise<void> {
    const actionByOperation: Record<PackageOperation, string> = {
      PUBLISH: 'DEFINITION_PACKAGE.PUBLISHED',
      DEACTIVATE: 'DEFINITION_PACKAGE.DEACTIVATED',
      REACTIVATE: 'DEFINITION_PACKAGE.REACTIVATED',
      ARCHIVE: 'DEFINITION_PACKAGE.ARCHIVED',
    };
    const descriptionByOperation: Record<PackageOperation, string> = {
      PUBLISH: publishContext?.mode === 'FORM_ONLY'
        ? 'Đã phát hành biểu mẫu và tiếp tục sử dụng quy trình hiện tại.'
        : publishContext?.mode === 'WORKFLOW_ONLY'
        ? 'Đã công bố phiên bản Workflow mới và giữ nguyên Form.'
        : 'Đã xuất bản đồng thời gói Form–Workflow.',
      DEACTIVATE: 'Đã ngưng hoạt động đồng thời gói Form–Workflow.',
      REACTIVATE: 'Đã kích hoạt lại đồng thời gói Form–Workflow.',
      ARCHIVE: 'Đã lưu trữ đồng thời gói Form–Workflow.',
    };
    await this.auditLogs.record(request, {
      action: actionByOperation[operation],
      description: descriptionByOperation[operation],
      outcome: AuditOutcome.SUCCESS,
      resource: {
        type: 'DEFINITION_PACKAGE',
        id: pair.form._id.toString(),
        code: pair.form.code,
        name: pair.form.name,
      },
      changes: {
        before: {
          status: previousStatus,
          formId: publishContext?.previousFormId ?? pair.form._id.toString(),
          workflowId: publishContext?.previousWorkflowId ?? pair.workflow._id.toString(),
        },
        after: {
          status: pair.form.status,
          formId: pair.form._id.toString(),
          workflowId: pair.workflow._id.toString(),
        },
      },
      metadata: {
        formDefinitionId: pair.form._id.toString(),
        workflowDefinitionId: pair.workflow._id.toString(),
        ...this.publicationMetadata(pair),
        ...(publishContext ? {
          componentAuditsRecorded: true,
          publishMode: publishContext.mode,
          formVersionBefore: publishContext.previousFormVersion ?? null,
          formVersionAfter: pair.form.version,
          workflowVersionBefore: publishContext.previousWorkflowVersion ?? null,
          workflowVersionAfter: pair.workflow.version,
        } : {}),
      },
    }, session);
  }

  private actorId(request: RequestWithContext): Types.ObjectId {
    const id = request.user?.id;
    if (!id || !Types.ObjectId.isValid(id)) throw new UnauthorizedException('Không thể xác định người dùng hiện tại.');
    return new Types.ObjectId(id);
  }

  private conflict(code: string, message: string): ConflictException {
    return new ConflictException({ code, message });
  }

  private isConcurrentTransactionError(error: unknown): boolean {
    if (!this.isRecord(error)) return false;
    if (error.code === 112 || error.code === 251) return true;
    const labels = error.errorLabels;
    return Array.isArray(labels) && labels.some((label) =>
      label === 'TransientTransactionError' || label === 'UnknownTransactionCommitResult');
  }

  private isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null;
  }

  private toResponse(pair: DefinitionPair, publishMode?: DefinitionPackagePublishMode) {
    return {
      status: pair.form.status,
      ...(publishMode ? { publishMode } : {}),
      formDefinition: {
        id: pair.form._id.toString(),
        code: pair.form.code,
        version: pair.form.version,
        status: pair.form.status,
      },
      workflowDefinition: {
        id: pair.workflow._id.toString(),
        code: pair.workflow.code,
        version: pair.workflow.version,
        status: pair.workflow.status,
      },
    };
  }
}
