import { useEffect, useId, useRef, useState } from 'react'
import { Info, Search } from 'lucide-react'
import type {
  AssigneeRuleType,
  FormDefinition,
  FormField,
  PositionScope,
  WorkflowActionType,
  WorkflowAssigneeRule,
  WorkflowBuilderReferenceData,
  WorkflowDefinition,
  WorkflowGraphValidationError,
} from '../../types/workflow'
import { isPositionScope, legacyAssigneeRuleTypes, positionScopeLabels, selectableAssigneeRuleTypes, workflowActionTypes } from '../../types/workflow'
import { normalizeSearchText } from '../../utils/formatters'
import { conditionOperatorLabels, operatorOptionsForField } from '../../utils/dynamic-form'
import { FilterSelect, type FilterSelectOption } from '../ui/FilterSelect'
import { PositionOptionText } from '../ui/PositionOptionText'
import { UppercaseCodeInput } from '../ui/UppercaseCodeInput'
import { assigneeRuleLabels, normalizeBpmnStepKey, workflowActionTypeLabels, type BpmnNodePatch, type BpmnNodeSelection } from './bpmn-workflow'

interface WorkflowDraftProperties {
  code: string
  name: string
  description: string
  formDefinitionId: string
}

interface WorkflowPropertiesPanelProps {
  workflow: WorkflowDraftProperties
  definition: WorkflowDefinition | null
  forms: readonly FormDefinition[]
  selection: BpmnNodeSelection | null
  issues: readonly WorkflowGraphValidationError[]
  focusedIssue?: { issue: WorkflowGraphValidationError } | null
  referenceData: WorkflowBuilderReferenceData
  disabled: boolean
  onWorkflowChange: (patch: Partial<WorkflowDraftProperties>) => void
  onNodeChange: (patch: BpmnNodePatch) => void
}

const legacyRequesterAttributes = [
  { value: 'departmentId', label: 'Phòng ban (cũ)' },
  { value: 'workUnitId', label: 'Đơn vị làm việc (cũ)' },
  { value: 'positionId', label: 'Chức danh (cũ)' },
  { value: 'employeeCode', label: 'Mã nhân viên (cũ)' },
  { value: 'managerEmployeeId', label: 'Quản lý trực tiếp (cũ)' },
]

const systemRequestAutoFillSources = new Set(['REQUEST_CODE', 'REQUEST_STATUS'])
const unsupportedConditionFieldTypes = new Set(['FILE', 'TABLE', 'SECTION', 'TEXTAREA'])

function matchesSelection(issue: WorkflowGraphValidationError, selection: BpmnNodeSelection): boolean {
  if (issue.elementId) return issue.elementId === selection.elementId
  const stepKey = normalizeBpmnStepKey(issue.stepKey)
  return Boolean(stepKey && stepKey === normalizeBpmnStepKey(selection.stepKey))
}

export function WorkflowPropertiesPanel({ workflow, definition, forms, selection, issues, focusedIssue, referenceData, disabled, onWorkflowChange, onNodeChange }: WorkflowPropertiesPanelProps) {
  const [touchedNodes, setTouchedNodes] = useState<Record<string, boolean>>({})
  const bodyRef = useRef<HTMLDivElement>(null)
  const selectedIssue = selection && focusedIssue && matchesSelection(focusedIssue.issue, selection) ? focusedIssue : null
  const selectedElementId = selection?.elementId

  useEffect(() => {
    if (!selectedIssue) return
    const frame = window.requestAnimationFrame(() => {
      const body = bodyRef.current
      if (!body) return
      const error = [...body.querySelectorAll<HTMLElement>('.field-error')]
        .find((fieldError) => fieldError.textContent === selectedIssue.issue.message)
      const field = error?.closest<HTMLElement>('.has-error')
      if (!field) return
      const offset = field.getBoundingClientRect().top - body.getBoundingClientRect().top
      body.scrollTop += offset - 12
    })
    return () => window.cancelAnimationFrame(frame)
  }, [selectedIssue, selectedElementId])

  if (!selection) {
    const issue = (path: string) => issues.find((item) => item.path === path)?.message
    return <div className="workflow-properties-body">
      <PropertyField label="Mã quy trình" required error={issue('code')}><UppercaseCodeInput value={workflow.code} disabled={disabled || Boolean(definition)} maxLength={80} onValueChange={(code) => onWorkflowChange({ code })} /></PropertyField>
      <PropertyField label="Tên quy trình" required error={issue('name')}><input value={workflow.name} disabled={disabled} maxLength={160} onChange={(event) => onWorkflowChange({ name: event.target.value })} /></PropertyField>
      <PropertyField label="Mô tả"><textarea value={workflow.description} disabled={disabled} rows={4} maxLength={2000} onChange={(event) => onWorkflowChange({ description: event.target.value })} /></PropertyField>
      <PropertyField label="Biểu mẫu liên kết" required error={issue('formDefinitionId')}><FilterSelect disabled={disabled || Boolean(definition)} menuPortal menuPlacement="auto" ariaLabel="Chọn biểu mẫu liên kết" value={workflow.formDefinitionId} options={[{ value: '', label: 'Chọn biểu mẫu nháp hoặc đã công bố' }, ...forms.map((form) => ({ value: form.id, label: `${form.code} · v${form.version} · ${form.name}` }))]} onChange={(value) => onWorkflowChange({ formDefinitionId: value })} /></PropertyField>
    </div>
  }

  const touchNodeField = (field: string) =>
    setTouchedNodes((current) => ({ ...current, [`${selection.elementId}:${field}`]: true }))
  const isNodeFieldTouched = (field: string) =>
    Boolean(touchedNodes[`${selection.elementId}:${field}`])

  const elementError = (...fields: string[]) => {
    const matchesField = (item: WorkflowGraphValidationError) =>
      fields.some((field) => item.path === field || item.path.endsWith(`.${field}`))
    const serverMessage = selectedIssue && matchesField(selectedIssue.issue)
      ? selectedIssue.issue.message
      : issues.find((item) => matchesSelection(item, selection) && matchesField(item))?.message
    if (serverMessage) return serverMessage
    if (fields.includes('name') && isNodeFieldTouched('name') && !selection.name.trim()) {
      return 'Tên hiển thị là bắt buộc.'
    }
    return undefined
  }
  const flowOptions = [{ value: '', label: 'Chọn đường nối' }, ...selection.outgoingFlows.map((flow) => ({ value: flow.id, label: flow.label }))]

  return <div className="workflow-properties-body" ref={bodyRef}>
    {selection.kind === 'SEQUENCE_FLOW' && (
      <section className="workflow-property-section is-first">
        <h3>Thông tin đường nối</h3>
        <PropertyField label="Tên hiển thị" error={elementError('name')}>
          <input
            value={selection.name}
            disabled={disabled}
            maxLength={160}
            placeholder="VD: Duyệt, Từ chối"
            onChange={(event) => onNodeChange({ name: event.target.value })}
          />
        </PropertyField>
      </section>
    )}

    {selection.kind === 'START' && (
      <section className="workflow-property-section is-first">
        <h3>Thông tin bước</h3>
        <PropertyField label="Tên hiển thị" required error={elementError('name')}>
          <input value={selection.name} disabled={disabled} maxLength={160} placeholder="VD: Bắt đầu" onChange={(event) => onNodeChange({ name: event.target.value })} onBlur={() => touchNodeField('name')} />
        </PropertyField>
      </section>
    )}

    {selection.kind === 'APPROVAL' && (
      <ApprovalProperties
        selection={selection}
        error={elementError}
        disabled={disabled}
        options={flowOptions}
        referenceData={referenceData}
        update={onNodeChange}
        onBlurName={() => touchNodeField('name')}
      />
    )}

    {selection.kind === 'ACTION' && (
      <ActionProperties
        selection={selection}
        form={forms.find((form) => form.id === workflow.formDefinitionId)}
        error={elementError}
        disabled={disabled}
        options={flowOptions}
        referenceData={referenceData}
        update={onNodeChange}
        onBlurName={() => touchNodeField('name')}
      />
    )}

    {selection.kind === 'CONDITION' && (
      <ConditionProperties
        selection={selection}
        form={forms.find((form) => form.id === workflow.formDefinitionId)}
        error={elementError}
        disabled={disabled}
        options={flowOptions}
        referenceData={referenceData}
        update={onNodeChange}
        onBlurName={() => touchNodeField('name')}
      />
    )}

    {selection.kind === 'END' && (
      <section className="workflow-property-section is-first">
        <h3>Thông tin bước</h3>
        <PropertyField label="Tên hiển thị" required error={elementError('name')}>
          <input value={selection.name} disabled={disabled} maxLength={160} placeholder="VD: Kết thúc" onChange={(event) => onNodeChange({ name: event.target.value })} onBlur={() => touchNodeField('name')} />
        </PropertyField>
      </section>
    )}
  </div>
}

const defaultActionStepNames = new Set([
  '',
  'Hành động tự động',
  'Trừ quỹ ngày phép năm',
  'Gửi thông báo tự động',
  'Trừ phép năm',
  'Quản lý quỹ: Trừ quỹ ngày phép năm',
  'Thông báo: Gửi thông báo tự động',
])

function ApprovalProperties({ selection, error, disabled, options, referenceData, update, onBlurName }: {
  selection: BpmnNodeSelection
  error: (...fields: string[]) => string | undefined
  disabled: boolean
  options: Array<{ value: string; label: string }>
  referenceData: WorkflowBuilderReferenceData
  update: (patch: BpmnNodePatch) => void
  onBlurName: () => void
}) {
  const rule = selection.assigneeRule
  const usesLegacyBranching = Boolean(selection.approveFlow || selection.rejectFlow) && !selection.nextFlow
  const usedForwardFlows = new Set(
    [
      usesLegacyBranching ? selection.approveFlow : selection.nextFlow,
      usesLegacyBranching ? selection.rejectFlow : '',
    ].filter(Boolean),
  )
  const isAllowedRevisionTarget = (kind?: BpmnNodeSelection['kind'] | null) =>
    kind === 'APPROVAL' || kind === 'CONDITION' || kind === 'ACTION'
  const selectedRevisionFlow = selection.outgoingFlows.find((flow) => flow.id === selection.revisionFlow)
  const hasEndRevisionFlow = Boolean(selectedRevisionFlow && selectedRevisionFlow.targetKind === 'END')
  const revisionFlowOptions = [
    { value: '', label: 'Quay lại bước hiện tại' },
    ...selection.outgoingFlows
      .filter((flow) => {
        if (flow.id === selection.revisionFlow) return true
        if (usedForwardFlows.has(flow.id)) return false
        return flow.targetKind ? isAllowedRevisionTarget(flow.targetKind) : true
      })
      .map((flow) => ({ value: flow.id, label: flow.label })),
  ]
  const hasDuplicateRevisionFlow = Boolean(selection.revisionFlow && usedForwardFlows.has(selection.revisionFlow))
  const revisionFlowError = error('revisionFlow', 'onRevisionStepKey')
    ?? (hasEndRevisionFlow
      ? 'Không được trỏ tới bước Kết thúc. Hãy chọn "Quay lại bước hiện tại" hoặc một bước xử lý khác.'
      : hasDuplicateRevisionFlow
        ? 'Không dùng chung mũi tên với Bước tiếp theo. Hãy chọn "Quay lại bước hiện tại" hoặc vẽ mũi tên riêng.'
        : undefined)
  const nextFlowError = error('nextFlow') ?? error('onNextStepKey')
  const showNextBranchSection = usesLegacyBranching || selection.outgoingFlows.length >= 2 || Boolean(nextFlowError)
  const showBranchSection = showNextBranchSection || selection.allowRevision

  const approverReferenceData: WorkflowBuilderReferenceData = {
    ...referenceData,
    roles: referenceData.approverRoles ?? referenceData.roles,
    users: referenceData.approverUsers ?? referenceData.users,
  }

  return <>
    <section className="workflow-property-section is-first">
      <h3>Thông tin bước</h3>
      <PropertyField label="Tên hiển thị" required error={error('name')}>
        <input value={selection.name} disabled={disabled} maxLength={160} placeholder="VD: Quản lý trực tiếp duyệt" onChange={(event) => update({ name: event.target.value })} onBlur={onBlurName} />
      </PropertyField>
    </section>

    <section className="workflow-property-section">
      <h3>Phê duyệt</h3>
      <AssigneeRuleFieldset
        label="Người phê duyệt"
        ariaLabel="Quy tắc người phê duyệt"
        roleLabel="Vai trò"
        positionLabel="Chức danh"
        userLabel="Người dùng"
        rule={rule}
        error={error}
        disabled={disabled}
        referenceData={approverReferenceData}
        onChange={(assigneeRule) => update({ assigneeRule })}
      />
      <PropertyField label="Thời hạn (giờ)" error={error('dueInHours')}>
        <input
          type="number"
          min={1}
          max={720}
          step={1}
          inputMode="numeric"
          placeholder="VD: 24"
          value={selection.dueInHours ?? ''}
          disabled={disabled}
          onKeyDown={(event) => {
            if (['.', ',', '-', '+', 'e', 'E'].includes(event.key)) event.preventDefault()
          }}
          onChange={(event) => {
            const digits = event.target.value.replace(/\D/g, '')
            if (!digits) {
              update({ dueInHours: undefined })
              return
            }
            const parsed = Number.parseInt(digits, 10)
            update({ dueInHours: Number.isFinite(parsed) && parsed >= 1 ? Math.min(720, parsed) : undefined })
          }}
        />
      </PropertyField>
    </section>

    <section className="workflow-property-section">
      <h3>Tùy chọn xử lý</h3>
      <div className="workflow-toggle-group">
          <SwitchRow checked={selection.allowReassign} disabled={disabled} label="Cho phép chuyển giao phê duyệt" onChange={(allowReassign) => update({ allowReassign })} />
        <SwitchRow checked={selection.allowRevision} disabled={disabled} label="Cho phép yêu cầu bổ sung" onChange={(allowRevision) => update({ allowRevision, ...(allowRevision ? {} : { revisionFlow: '' }) })} />
      </div>
    </section>

    {showBranchSection && (
      <section className="workflow-property-section">
        <h3>Điều hướng tiếp theo</h3>
        {showNextBranchSection && (
          usesLegacyBranching ? (
            <>
              <PropertyField label="Khi duyệt" required error={error('approveFlow', 'onApproveStepKey')}><FilterSelect disabled={disabled} menuPortal menuPlacement="auto" ariaLabel="Đường nối khi duyệt" value={selection.approveFlow} options={options} onChange={(value) => update({ approveFlow: value, ...(value && value === selection.revisionFlow ? { revisionFlow: '' } : {}) })} /></PropertyField>
              <PropertyField label="Khi từ chối" required error={error('rejectFlow', 'onRejectStepKey')}><FilterSelect disabled={disabled} menuPortal menuPlacement="auto" ariaLabel="Đường nối khi từ chối" value={selection.rejectFlow} options={options} onChange={(value) => update({ rejectFlow: value, ...(value && value === selection.revisionFlow ? { revisionFlow: '' } : {}) })} /></PropertyField>
            </>
          ) : (
            <PropertyField label="Bước tiếp theo" required error={nextFlowError}>
              <FilterSelect disabled={disabled} menuPortal menuPlacement="auto" ariaLabel="Đường nối bước tiếp theo" value={selection.nextFlow} options={options} onChange={(value) => update({ nextFlow: value, ...(value && value === selection.revisionFlow ? { revisionFlow: '' } : {}) })} />
            </PropertyField>
          )
        )}
        {selection.allowRevision && (
          <PropertyField label="Bước tiếp nhận khi gửi lại" error={revisionFlowError}>
            <FilterSelect
              disabled={disabled}
              menuPortal
              menuPlacement="auto"
              ariaLabel="Đường nối tiếp nhận khi gửi lại"
              value={selection.revisionFlow}
              options={revisionFlowOptions}
              onChange={(value) => update({ revisionFlow: value })}
            />
          </PropertyField>
        )}
      </section>
    )}
  </>
}

function ActionProperties({ selection, form, error, disabled, options, referenceData, update, onBlurName }: {
  selection: BpmnNodeSelection
  form?: FormDefinition
  error: (...fields: string[]) => string | undefined
  disabled: boolean
  options: Array<{ value: string; label: string }>
  referenceData: WorkflowBuilderReferenceData
  update: (patch: BpmnNodePatch) => void
  onBlurName: () => void
}) {
  const numberFields = (form?.fields ?? []).filter((item) => item.type === 'NUMBER' && !item.autoFill)
  const hasSelectedNumberField = Boolean(
    selection.actionFieldKey && numberFields.some((item) => item.key === selection.actionFieldKey),
  )
  const hasStaleSelectedField = Boolean(
    selection.actionFieldKey && numberFields.length > 0 && !hasSelectedNumberField,
  )
  const nextFlowError = error('nextFlow') ?? error('onNextStepKey')
  const showNextBranchSection = selection.outgoingFlows.length >= 2 || Boolean(nextFlowError)

  function handleActionTypeChange(value: string) {
    const nextActionType = value as WorkflowActionType
    const currentTrimmedName = selection.name.trim()
    const shouldAutoRename = defaultActionStepNames.has(currentTrimmedName)
    update({
      actionType: nextActionType,
      ...(shouldAutoRename ? { name: workflowActionTypeLabels[nextActionType] } : {}),
      actionFieldKey:
        nextActionType === 'SEND_NOTIFICATION'
          ? ''
          : (hasSelectedNumberField ? selection.actionFieldKey : (numberFields[0]?.key || '')),
    })
  }

  return <>
    <section className="workflow-property-section is-first">
      <h3>Thông tin bước</h3>
      <PropertyField label="Tên hiển thị" required error={error('name')}>
        <input value={selection.name} disabled={disabled} maxLength={160} placeholder="VD: Gửi thông báo tự động" onChange={(event) => update({ name: event.target.value })} onBlur={onBlurName} />
      </PropertyField>
    </section>

    <section className="workflow-property-section">
      <h3>Cấu hình hành động</h3>
      <PropertyField label="Loại hành động" required error={error('actionType')}>
        <FilterSelect
          disabled={disabled}
          menuPortal
          menuPlacement="auto"
          ariaLabel="Loại hành động tự động"
          value={selection.actionType}
          options={workflowActionTypes.map((type) => ({ value: type, label: workflowActionTypeLabels[type] }))}
          onChange={handleActionTypeChange}
        />
      </PropertyField>

      {selection.actionType === 'BALANCE_DEDUCT' && (
        <PropertyField label="Trường số ngày nghỉ cần trừ" required error={error('fieldKey')}>
          {numberFields.length === 0 ? (
            <>
              <FilterSelect
                disabled
                ariaLabel="Trường số ngày phép trên biểu mẫu"
                placeholder="Chưa có trường kiểu Số phù hợp"
                value=""
                options={[]}
                onChange={() => undefined}
              />
              <WorkflowFieldHint>Vui lòng thêm trường kiểu Số vào biểu mẫu để cấu hình hành động này.</WorkflowFieldHint>
            </>
          ) : (
            <>
              <FilterSelect
                disabled={disabled}
                invalid={Boolean(error('fieldKey') || hasStaleSelectedField)}
                menuPortal
                menuPlacement="auto"
                ariaLabel="Trường số ngày phép trên biểu mẫu"
                placeholder="Chọn trường kiểu Số trên biểu mẫu"
                value={hasSelectedNumberField ? selection.actionFieldKey : ''}
                options={numberFields.map((field) => ({ value: field.key, label: `${field.label} (${field.key})` }))}
                onChange={(value) => update({ actionFieldKey: value })}
              />
              {hasStaleSelectedField && !error('fieldKey') && (
                <WorkflowFieldHint>
                  Trường số ngày đã chọn trước đó không còn tồn tại trên biểu mẫu. Hãy chọn lại trường phù hợp.
                </WorkflowFieldHint>
              )}
            </>
          )}
        </PropertyField>
      )}

      {selection.actionType === 'SEND_NOTIFICATION' && (
        <>
          <AssigneeRuleFieldset
            notification
            label="Người nhận thông báo"
            ariaLabel="Quy tắc người nhận thông báo"
            roleLabel="Vai trò nhận thông báo"
            positionLabel="Chức danh"
            userLabel="Người dùng nhận thông báo"
            rule={selection.actionAssigneeRule}
            error={error}
            disabled={disabled}
            referenceData={referenceData}
            onChange={(actionAssigneeRule) => update({ actionAssigneeRule })}
          />
          <PropertyField label="Tiêu đề thông báo (tùy chọn)" error={error('notificationTitle')}>
            <input type="text" maxLength={160} placeholder="Mặc định theo tên bước" value={selection.actionNotificationTitle} disabled={disabled} onChange={(event) => update({ actionNotificationTitle: event.target.value })} />
          </PropertyField>
          <PropertyField label="Nội dung thông báo (tùy chọn)" error={error('notificationMessage')}>
            <textarea rows={3} maxLength={500} placeholder="Mặc định thông báo mã phiếu và tên người gửi" value={selection.actionNotificationMessage} disabled={disabled} onChange={(event) => update({ actionNotificationMessage: event.target.value })} />
          </PropertyField>
        </>
      )}
    </section>

    {showNextBranchSection && (
      <section className="workflow-property-section">
        <h3>Điều hướng tiếp theo</h3>
        <PropertyField label="Bước tiếp theo" required error={nextFlowError}>
          <FilterSelect disabled={disabled} menuPortal menuPlacement="auto" ariaLabel="Đường nối bước tiếp theo" value={selection.nextFlow} options={options} onChange={(value) => update({ nextFlow: value })} />
        </PropertyField>
      </section>
    )}
  </>
}

const approvalOutcomeValues = [
  { id: 'APPROVED', label: 'Phê duyệt' },
  { id: 'REJECTED', label: 'Từ chối' },
]

function ConditionProperties({ selection, form, error, disabled, options, referenceData, update, onBlurName }: {
  selection: BpmnNodeSelection
  form?: FormDefinition
  error: (...fields: string[]) => string | undefined
  disabled: boolean
  options: Array<{ value: string; label: string }>
  referenceData: WorkflowBuilderReferenceData
  update: (patch: BpmnNodePatch) => void
  onBlurName: () => void
}) {
  const field = selection.conditionSource === 'FORM_FIELD' ? form?.fields.find((item) => item.key === selection.conditionFieldKey) : undefined
  const operators = selection.conditionSource === 'FORM_FIELD' ? operatorOptionsForField(field) : ['EQUALS', 'NOT_EQUALS', 'IN'] as const
  const formFields = (form?.fields ?? []).filter((item) => {
    if (unsupportedConditionFieldTypes.has(item.type)) return false
    if (!item.autoFill) return true
    if (systemRequestAutoFillSources.has(item.autoFill.source)) return false
    return item.autoFill.source !== 'REQUESTER_WORK_UNIT_NAME'
  })
  const legacyRequesterAttr = selection.conditionSource === 'REQUESTER_ATTRIBUTE'
    ? legacyRequesterAttributes.find((item) => item.value === selection.conditionFieldKey)
    : undefined
  const conditionTargetOptions: FilterSelectOption[] = [
    { value: 'APPROVAL_OUTCOME:decision', label: 'Kết quả bước duyệt trước', group: 'Phê duyệt' },
    ...formFields.map((item) => ({ value: `FORM_FIELD:${item.key}`, label: item.label, group: 'Biểu mẫu' })),
    ...(selection.conditionSource === 'FORM_FIELD' &&
    selection.conditionFieldKey &&
    !formFields.some((item) => item.key === selection.conditionFieldKey)
      ? [{
          value: `FORM_FIELD:${selection.conditionFieldKey}`,
          label: field
            ? `${field.label} (không dùng làm điều kiện)`
            : `${selection.conditionFieldKey} (không còn trên biểu mẫu)`,
          group: 'Biểu mẫu',
        }]
      : []),
    ...(selection.conditionSource === 'REQUESTER_ATTRIBUTE' && selection.conditionFieldKey
      ? [{
          value: `REQUESTER_ATTRIBUTE:${selection.conditionFieldKey}`,
          label: legacyRequesterAttr?.label ?? `${selection.conditionFieldKey} (thuộc tính cũ)`,
          group: 'Biểu mẫu',
        }]
      : []),
  ]
  const selectedTarget = selection.conditionSource === 'APPROVAL_OUTCOME'
    ? 'APPROVAL_OUTCOME:decision'
    : selection.conditionFieldKey
      ? `${selection.conditionSource}:${selection.conditionFieldKey}`
      : ''
  const isStreamlinedApprovalOutcome =
    selection.conditionSource === 'APPROVAL_OUTCOME' &&
    selection.conditionOperator === 'EQUALS' &&
    selection.conditionValue === 'APPROVED'
  const showOperatorAndValue = Boolean(selectedTarget) && !isStreamlinedApprovalOutcome
  const trueBranchLabel = isStreamlinedApprovalOutcome ? 'Khi được phê duyệt' : 'Nếu thỏa điều kiện, chuyển đến'
  const falseBranchLabel = isStreamlinedApprovalOutcome ? 'Khi bị từ chối' : 'Nếu không thỏa, chuyển đến'

  function handleTargetChange(target: string) {
    const separatorIndex = target.indexOf(':')
    if (separatorIndex < 0) return
    const nextSource = target.slice(0, separatorIndex) as BpmnNodeSelection['conditionSource']
    const nextFieldKey = target.slice(separatorIndex + 1)
    if (nextSource === 'APPROVAL_OUTCOME') {
      update({
        conditionSource: 'APPROVAL_OUTCOME',
        conditionFieldKey: 'decision',
        conditionOperator: 'EQUALS',
        conditionValue: 'APPROVED',
      })
      return
    }
    update({
      conditionSource: nextSource,
      conditionFieldKey: nextFieldKey,
      conditionOperator: 'EQUALS',
      conditionValue: '',
    })
  }

  const conditionTargetError = error('condition', 'fieldKey', 'source')
  const operatorError = error('operator')
  const valueError = error('value', 'valueJson')
  const trueFlowError = error('trueFlow', 'onTrueStepKey')
  const falseFlowError = error('falseFlow', 'onFalseStepKey')

  return <>
    <section className="workflow-property-section is-first">
      <h3>Thông tin bước</h3>
      <PropertyField label="Tên hiển thị" required error={error('name')}>
        <input value={selection.name} disabled={disabled} maxLength={160} placeholder="VD: Kiểm tra kết quả duyệt" onChange={(event) => update({ name: event.target.value })} onBlur={onBlurName} />
      </PropertyField>
    </section>
    <section className="workflow-property-section"><h3>Điều kiện</h3>
      <PropertyField label="Điều kiện kiểm tra" required error={conditionTargetError}>
        <FilterSelect
          disabled={disabled}
          invalid={Boolean(conditionTargetError)}
          menuPortal
          menuPlacement="auto"
          ariaLabel="Điều kiện kiểm tra"
          placeholder="Chọn điều kiện kiểm tra"
          value={selectedTarget}
          options={conditionTargetOptions}
          onChange={handleTargetChange}
        />
      </PropertyField>
      {showOperatorAndValue && (
        <>
          <PropertyField label="Toán tử" required error={operatorError}>
            <FilterSelect
              disabled={disabled}
              invalid={Boolean(operatorError)}
              menuPortal
              menuPlacement="auto"
              ariaLabel="Toán tử điều kiện"
              value={selection.conditionOperator}
              options={[
                ...operators.map((operator) => ({ value: operator, label: conditionOperatorLabels[operator] })),
                ...(!operators.includes(selection.conditionOperator) ? [{
                  value: selection.conditionOperator,
                  label: conditionOperatorLabels[selection.conditionOperator],
                }] : []),
              ]}
              onChange={(value) => {
                const nextOperator = value as BpmnNodeSelection['conditionOperator']
                const currentValue = selection.conditionValue
                const nextValue = nextOperator === 'IN'
                  ? (Array.isArray(currentValue) ? currentValue : [])
                  : (Array.isArray(currentValue) ? '' : currentValue)
                update({ conditionOperator: nextOperator, conditionValue: nextValue })
              }}
            />
          </PropertyField>
          <ConditionValue key={`${selection.elementId}:${selection.conditionSource}:${selection.conditionFieldKey}:${selection.conditionOperator}`} source={selection.conditionSource} fieldKey={selection.conditionFieldKey} field={field} operator={selection.conditionOperator} value={selection.conditionValue} error={valueError} referenceData={referenceData} disabled={disabled} onChange={(conditionValue) => update({ conditionValue })} />
        </>
      )}
    </section>
    <section className="workflow-property-section"><h3>Điều hướng tiếp theo</h3>
      <PropertyField label={trueBranchLabel} required error={trueFlowError}><FilterSelect disabled={disabled} invalid={Boolean(trueFlowError)} menuPortal menuPlacement="auto" ariaLabel={`Đường nối ${trueBranchLabel}`} value={selection.trueFlow} options={options} onChange={(value) => update({ trueFlow: value })} /></PropertyField>
      <PropertyField label={falseBranchLabel} required error={falseFlowError}><FilterSelect disabled={disabled} invalid={Boolean(falseFlowError)} menuPortal menuPlacement="auto" ariaLabel={`Đường nối ${falseBranchLabel}`} value={selection.falseFlow} options={options} onChange={(value) => update({ falseFlow: value })} /></PropertyField>
    </section>
  </>
}

function uniqueItems(items: Array<{ id: string; label: string }>): Array<{ id: string; label: string }> {
  const seen = new Set<string>()
  return items.filter((item) => {
    if (!item.id || seen.has(item.id)) return false
    seen.add(item.id)
    return true
  })
}

function autoFillConditionItems(field: FormField | undefined, referenceData: WorkflowBuilderReferenceData): Array<{ id: string; label: string }> | null {
  const source = field?.autoFill?.source
  if (!source) return null
  if (source === 'REQUESTER_DEPARTMENT_NAME' || source === 'REQUESTER_WORK_UNIT_NAME') {
    const items = uniqueItems((referenceData.departments ?? []).map((item) => ({ id: item.name, label: `${item.name} (${item.code})` })))
    return items.length ? items : null
  }
  if (source === 'REQUESTER_POSITION_NAME') {
    const items = uniqueItems(referenceData.positions.map((item) => ({ id: item.name, label: `${item.name} (${item.code})` })))
    return items.length ? items : null
  }
  if (source === 'REQUESTER_EMPLOYEE_CODE') {
    const items = uniqueItems((referenceData.employees ?? []).map((item) => ({ id: item.employeeCode, label: `${item.employeeCode} · ${item.fullName}` })))
    return items.length ? items : null
  }
  if (source === 'REQUESTER_FULL_NAME' || source === 'REQUESTER_DIRECT_MANAGER_NAME') {
    const items = uniqueItems((referenceData.employees ?? []).map((item) => ({ id: item.fullName, label: `${item.fullName} (${item.employeeCode})` })))
    return items.length ? items : null
  }
  return null
}

function requesterAttributeItems(fieldKey: string, referenceData: WorkflowBuilderReferenceData): Array<{ id: string; label: string }> | null {
  if (fieldKey === 'departmentId' || fieldKey === 'workUnitId') {
    const departments = referenceData.departments ?? []
    return departments.length ? departments.map((item) => ({ id: item.id, label: `${item.name} (${item.code})` })) : null
  }
  if (fieldKey === 'positionId') {
    return referenceData.positions.length ? referenceData.positions.map((item) => ({ id: item.id, label: `${item.name} (${item.code})` })) : null
  }
  if (fieldKey === 'managerEmployeeId') {
    const employees = referenceData.employees ?? []
    return employees.length ? employees.map((item) => ({ id: item.id, label: `${item.fullName} (${item.employeeCode})` })) : null
  }
  return null
}

function ConditionValue({ source, fieldKey, field, operator, value, error, referenceData, disabled, onChange }: {
  source: BpmnNodeSelection['conditionSource']
  fieldKey: string
  field?: FormField
  operator: BpmnNodeSelection['conditionOperator']
  value: unknown
  error?: string
  referenceData: WorkflowBuilderReferenceData
  disabled: boolean
  onChange: (value: unknown) => void
}) {
  if (source === 'APPROVAL_OUTCOME') {
    if (operator === 'IN') {
      const selected = Array.isArray(value) ? value.map((item) => String(item)) : []
      return <CheckboxCollection label="Giá trị so sánh" required items={approvalOutcomeValues} selected={selected} disabled={disabled} error={error} onChange={onChange} />
    }
    const current = typeof value === 'string' ? value : ''
    return <PropertyField label="Giá trị so sánh" required error={error}><FilterSelect disabled={disabled} invalid={Boolean(error)} menuPortal menuPlacement="auto" ariaLabel="Giá trị điều kiện" value={current} options={[{ value: '', label: 'Chọn kết quả' }, ...approvalOutcomeValues.map((item) => ({ value: item.id, label: item.label }))]} onChange={onChange} /></PropertyField>
  }
  const catalogItems = source === 'REQUESTER_ATTRIBUTE'
    ? requesterAttributeItems(fieldKey, referenceData)
    : source === 'FORM_FIELD'
      ? autoFillConditionItems(field, referenceData)
      : null
  if (catalogItems) {
    if (operator === 'IN') {
      const selected = Array.isArray(value) ? value.map((item) => String(item)) : []
      return <CheckboxCollection label="Giá trị so sánh" required items={catalogItems} selected={selected} disabled={disabled} error={error} onChange={onChange} />
    }
    const current = typeof value === 'string' ? value : ''
    const selectOptions = [
      { value: '', label: 'Chọn giá trị' },
      ...catalogItems.map((item) => ({ value: item.id, label: item.label })),
      ...(current && !catalogItems.some((item) => item.id === current) ? [{ value: current, label: current }] : []),
    ]
    return <PropertyField label="Giá trị so sánh" required error={error}><FilterSelect disabled={disabled} invalid={Boolean(error)} menuPortal menuPlacement="auto" ariaLabel="Giá trị điều kiện" value={current} options={selectOptions} onChange={onChange} /></PropertyField>
  }

  if (field?.type === 'BOOLEAN') {
    if (operator === 'IN') {
      const booleanItems = [{ id: 'true', label: 'Đúng (Có)' }, { id: 'false', label: 'Sai (Không)' }]
      const selected = Array.isArray(value) ? value.filter((item): item is boolean => typeof item === 'boolean').map((item) => String(item)) : []
      return <CheckboxCollection label="Giá trị so sánh" required items={booleanItems} selected={selected} disabled={disabled} error={error} onChange={(ids) => onChange(ids.map((id) => id === 'true'))} />
    }
    const current = typeof value === 'boolean' ? String(value) : ''
    return <PropertyField label="Giá trị so sánh" required error={error}><FilterSelect disabled={disabled} invalid={Boolean(error)} menuPortal menuPlacement="auto" ariaLabel="Giá trị điều kiện" value={current} options={[{ value: '', label: 'Chọn giá trị' }, { value: 'true', label: 'Đúng (Có)' }, { value: 'false', label: 'Sai (Không)' }]} onChange={(next) => onChange(next === '' ? '' : next === 'true')} /></PropertyField>
  }

  if (field && ['SELECT', 'RADIO', 'MULTI_SELECT', 'CHECKBOX'].includes(field.type) && field.options?.length) {
    const optionItems = field.options.map((option) => ({ id: option.value, label: option.label }))
    if (operator === 'IN' || ['MULTI_SELECT', 'CHECKBOX'].includes(field.type)) {
      const selected = Array.isArray(value) ? value.map((item) => String(item)) : []
      return <CheckboxCollection label="Giá trị so sánh" required items={optionItems} selected={selected} disabled={disabled} error={error} onChange={onChange} />
    }
    return <PropertyField label="Giá trị so sánh" required error={error}><FilterSelect disabled={disabled} invalid={Boolean(error)} menuPortal menuPlacement="auto" ariaLabel="Giá trị điều kiện" value={typeof value === 'string' ? value : ''} options={[{ value: '', label: 'Chọn giá trị' }, ...field.options.map((option) => ({ value: option.value, label: option.label }))]} onChange={onChange} /></PropertyField>
  }

  const isNumericField = Boolean(field && ['NUMBER', 'CURRENCY'].includes(field.type))
  if (operator === 'IN' && isNumericField) {
    return <NumberListConditionInput value={value} disabled={disabled} error={error} onChange={onChange} />
  }

  const type = isNumericField ? 'number' : field?.type === 'DATE' ? 'date' : field?.type === 'DATETIME' ? 'datetime-local' : 'text'
  const inputValue = Array.isArray(value) ? value.join(', ') : typeof value === 'string' || typeof value === 'number' ? String(value) : ''
  return <PropertyField label={operator === 'IN' ? 'Giá trị (phân cách bằng dấu phẩy)' : 'Giá trị so sánh'} required error={error}><input type={type} value={inputValue} disabled={disabled} aria-invalid={error ? true : undefined} placeholder="Nhập giá trị" onChange={(event) => onChange(operator === 'IN' ? event.target.value.split(',').map((item) => item.trim()).filter(Boolean) : type === 'number' && event.target.value !== '' ? Number(event.target.value) : event.target.value)} /></PropertyField>
}

function NumberListConditionInput({ value, disabled, error, onChange }: { value: unknown; disabled: boolean; error?: string; onChange: (value: number[]) => void }) {
  const normalizeNumbers = (input: unknown): number[] => (
    Array.isArray(input)
      ? input.filter((item): item is number => typeof item === 'number' && Number.isFinite(item))
      : []
  )
  const initialNumbers = normalizeNumbers(value)
  const [text, setText] = useState(() => initialNumbers.join(', '))
  const lastEmittedRef = useRef<string>(JSON.stringify(initialNumbers))

  useEffect(() => {
    const normalized = normalizeNumbers(value)
    const serialized = JSON.stringify(normalized)
    if (serialized !== lastEmittedRef.current) {
      lastEmittedRef.current = serialized
      setText(normalized.join(', '))
    }
  }, [value])

  return <PropertyField label="Giá trị số (phân cách bằng dấu phẩy)" required error={error}><input type="text" value={text} disabled={disabled} aria-invalid={error ? true : undefined} placeholder="VD: 1, 2, 3" onChange={(event) => {
    const raw = event.target.value
    setText(raw)
    const nextNumbers = raw.split(',').map((item) => item.trim()).filter(Boolean).map(Number).filter((item) => Number.isFinite(item))
    lastEmittedRef.current = JSON.stringify(nextNumbers)
    onChange(nextNumbers)
  }} /></PropertyField>
}

function AssigneeRuleFieldset({
  notification = false,
  label,
  ariaLabel,
  roleLabel,
  positionLabel,
  userLabel,
  rule,
  error,
  disabled,
  referenceData,
  onChange,
}: {
  notification?: boolean
  label: string
  ariaLabel: string
  roleLabel: string
  positionLabel: string
  userLabel: string
  rule: WorkflowAssigneeRule
  error: (field: string) => string | undefined
  disabled: boolean
  referenceData: WorkflowBuilderReferenceData
  onChange: (rule: WorkflowAssigneeRule) => void
}) {
  const isRoleRule = rule.type === 'ROLE' || rule.type === 'ROLE_IN_REQUESTER_DEPARTMENT'
  const selectValue = isPositionScope(rule.type) ? 'POSITION' : rule.type
  const scopeError = isPositionScope(rule.type) ? error('assigneeRule.type') ?? error('assigneeRuleType') : undefined
  const assigneeRuleOptions = [
    ...(legacyAssigneeRuleTypes.includes(rule.type as never) ? [rule.type] : []),
    ...selectableAssigneeRuleTypes,
  ].map((type) => ({ value: type, label: assigneeRuleLabels[type] }))

  const setRule = (patch: Partial<WorkflowAssigneeRule>) =>
    onChange({ ...rule, ...patch })

  return (
    <>
      <PropertyField label={label} required error={error('assigneeRule') ?? (!isPositionScope(rule.type) ? error('assigneeRule.type') ?? error('assigneeRuleType') : undefined)}>
        <FilterSelect
          disabled={disabled}
          menuPortal
          menuPlacement="auto"
          ariaLabel={ariaLabel}
          value={selectValue}
          placeholder={isRoleRule ? `${assigneeRuleLabels[rule.type]} (cấu hình cũ)` : undefined}
          options={assigneeRuleOptions}
          onChange={(value) => {
            if (value !== selectValue) onChange({ type: value as AssigneeRuleType })
          }}
        />
      </PropertyField>

      {isPositionScope(rule.type) && (
        <PositionScopeFields scope={rule.type} rule={rule} referenceData={referenceData} disabled={disabled}
          positionLabel={positionLabel} notification={notification} scopeError={scopeError} error={error} onChange={onChange} />
      )}

      {isRoleRule && (
        <CheckboxCollection
          label={roleLabel}
          error={error('roleIds')}
          items={referenceData.roles.map((item) => ({ id: item.id, label: `${item.name} (${item.key})` }))}
          selected={rule.roleIds ?? []}
          disabled
          searchPlaceholder="Tìm theo tên hoặc mã vai trò..."
          onChange={() => {}}
        />
      )}

      {rule.type === 'SPECIFIC_USER' && (
        <CheckboxCollection
          label={userLabel}
          error={error('userIds')}
          items={referenceData.users.map((item) => ({ id: item.id, label: `${item.name} · ${item.email}` }))}
          selected={rule.userIds ?? []}
          disabled={disabled}
          searchPlaceholder="Tìm theo họ tên hoặc email..."
          onChange={(userIds) => setRule({ userIds })}
        />
      )}
    </>
  )
}

function SwitchRow({ label, checked, disabled, onChange }: {
  label: string
  checked: boolean
  disabled: boolean
  onChange: (checked: boolean) => void
}) {
  return (
    <label className={`workflow-switch-toggle${disabled ? ' is-disabled' : ''}`}>
      <span>{label}</span>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
      <span className="workflow-switch-track" aria-hidden="true" />
    </label>
  )
}

const configurableScopes = ['POSITION', 'POSITION_IN_DEPARTMENT'] as const satisfies readonly PositionScope[]
const scopeOptions = configurableScopes.map((value) => ({ value, label: positionScopeLabels[value] }))

function PositionScopeFields({ scope, rule, referenceData, disabled, positionLabel, notification, scopeError, error, onChange }: {
  scope: PositionScope
  rule: WorkflowAssigneeRule
  referenceData: WorkflowBuilderReferenceData
  disabled: boolean
  positionLabel: string
  notification: boolean
  scopeError?: string
  error: (field: string) => string | undefined
  onChange: (rule: WorkflowAssigneeRule) => void
}) {
  const departments = referenceData.departments ?? []
  const selectedDepartment = departments.find((department) => department.id === rule.departmentId)
  const fixedDepartment = scope === 'POSITION_IN_DEPARTMENT'
  const legacyScope = scope === 'POSITION_IN_REQUESTER_DEPARTMENT'
  const departmentError = error('departmentId')
  const availablePositions = (type: PositionScope, department?: typeof selectedDepartment) => {
    if (type !== 'POSITION_IN_DEPARTMENT') return referenceData.positions
    const ids = new Set(department?.notificationPositionIds)
    return referenceData.positions.filter((item) => ids.has(item.id))
  }
  const update = (type: PositionScope, departmentId?: string, positionIds = rule.positionIds ?? []) => {
    const department = departments.find((item) => item.id === departmentId)
    const validIds = new Set(availablePositions(type, department).map((item) => item.id))
    onChange({ type, ...(type === 'POSITION_IN_DEPARTMENT' && departmentId ? { departmentId } : {}),
      positionIds: positionIds.filter((id) => validIds.has(id)) })
  }
  const scopedPositions = availablePositions(scope, selectedDepartment)
  return (
    <>
      <PropertyField label="Phạm vi phòng ban" required error={scopeError}>
        <FilterSelect ariaLabel="Phạm vi phòng ban" menuPortal menuPlacement="auto" value={scope} options={scopeOptions}
          placeholder={legacyScope ? `${positionScopeLabels[scope]} (cấu hình cũ)` : undefined}
          disabled={disabled} invalid={Boolean(scopeError)} onChange={(value) => {
            if (value !== scope && (value === 'POSITION' || value === 'POSITION_IN_DEPARTMENT')) update(value)
          }} />
        {legacyScope && !disabled && !scopeError && <WorkflowFieldHint>Chọn Toàn công ty hoặc Phòng ban cụ thể trước khi phát hành.</WorkflowFieldHint>}
      </PropertyField>
      {fixedDepartment && <PropertyField label="Phòng ban" required error={departmentError}>
        <FilterSelect
          ariaLabel={notification ? 'Phòng ban nhận thông báo' : 'Phòng ban phê duyệt'}
          placeholder={rule.departmentId && !selectedDepartment ? 'Phòng ban không còn khả dụng' : 'Chọn phòng ban'}
          searchLabel="Tìm phòng ban"
          menuPortal
          menuPlacement="auto"
          value={rule.departmentId ?? ''}
          disabled={disabled}
          invalid={Boolean(departmentError)}
          options={departments.map((department) => ({ value: department.id, label: department.name }))}
          onChange={(departmentId) => update(scope, departmentId)}
        />
      </PropertyField>}
      <CheckboxCollection
        label={positionLabel}
        required
        variant="positions"
        items={scopedPositions.map(({ id, name, code }) => ({ id, label: name, code }))}
        selected={rule.positionIds ?? []}
        disabled={disabled || legacyScope || (fixedDepartment && !selectedDepartment)}
        emptyText={fixedDepartment && !selectedDepartment ? 'Chọn phòng ban để xem chức danh.' : undefined}
        error={error('positionIds')}
        searchPlaceholder="Tìm theo tên hoặc mã chức danh..."
        onChange={(positionIds) => update(scope, rule.departmentId, positionIds)}
      />
    </>
  )
}

function CheckboxCollection({
  label,
  required = false,
  items,
  selected,
  disabled,
  error,
  emptyText = 'Không có dữ liệu phù hợp.',
  searchPlaceholder = 'Tìm nhanh...',
  variant,
  onChange,
}: {
  label: string
  required?: boolean
  items: Array<{ id: string; label: string; code?: string }>
  variant?: 'positions'
  selected: readonly string[]
  disabled: boolean
  error?: string
  emptyText?: string
  searchPlaceholder?: string
  onChange: (ids: string[]) => void
}) {
  const errorId = useId()
  const [searchQuery, setSearchQuery] = useState('')
  const normalizedQuery = normalizeSearchText(searchQuery)
  const filteredItems = normalizedQuery
    ? items.filter(({ label, code }) =>
      normalizeSearchText(code === undefined ? label : `${label} (${code})`).includes(normalizedQuery))
    : items

  return (
    <fieldset className={error ? 'workflow-checkbox-collection has-error' : 'workflow-checkbox-collection'} aria-invalid={error ? true : undefined} aria-describedby={error ? errorId : undefined}>
      <legend className={required ? 'required-field-label' : undefined}>{label}</legend>
      {items.length > 0 && (
        <div className="workflow-checkbox-search">
          <Search size={14} strokeWidth={2} aria-hidden="true" />
          <input
            type="text"
            value={searchQuery}
            disabled={disabled}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
            onChange={(event) => setSearchQuery(event.target.value)}
          />
          {searchQuery && !disabled && (
            <button
              type="button"
              className="workflow-checkbox-search-clear"
              aria-label="Xóa từ khóa tìm kiếm"
              onClick={() => setSearchQuery('')}
            >
              ×
            </button>
          )}
        </div>
      )}
      <div className={variant === 'positions' ? 'workflow-checkbox-list workflow-position-list position-option-list' : 'workflow-checkbox-list'}>
        {filteredItems.length ? (
          filteredItems.map((item) => (
            <label key={item.id} className={item.code === undefined ? undefined : 'position-option-row'}>
              <input
                type="checkbox"
                checked={selected.includes(item.id)}
                disabled={disabled}
                onChange={() =>
                  onChange(
                    selected.includes(item.id)
                      ? selected.filter((id) => id !== item.id)
                      : [...selected, item.id],
                  )
                }
              />
              {item.code === undefined ? <span>{item.label}</span> : <PositionOptionText name={item.label} code={item.code} />}
            </label>
          ))
        ) : (
          <p>{emptyText}</p>
        )}
      </div>
      {error && <small id={errorId} className="field-error">{error}</small>}
    </fieldset>
  )
}

function PropertyField({ label, required = false, error, children }: { label: string; required?: boolean; error?: string; children: React.ReactNode }) {
  return <label className={error ? 'form-builder-property-field has-error' : 'form-builder-property-field'}><span className={required ? 'required-field-label' : ''}>{label}</span>{children}{error && <small className="field-error">{error}</small>}</label>
}

function WorkflowFieldHint({ children }: { children: React.ReactNode }) {
  return <span className="workflow-field-hint" role="status">
    <Info size={14} aria-hidden="true" />
    <span>{children}</span>
  </span>
}
