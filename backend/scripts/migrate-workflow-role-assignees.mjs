import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createHash, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import mongoose from 'mongoose';
import { BpmnWorkflowCompilerService } from '../dist/workflow-definitions/bpmn-workflow-compiler.service.js';
import { WorkflowGraphValidatorService } from '../dist/workflow-definitions/workflow-graph-validator.service.js';
import { WorkflowDefinitionsService } from '../dist/workflow-definitions/workflow-definitions.service.js';
import { WorkflowDefinitionSchema, WORKFLOW_BPMN_EXTENSION_NAMESPACE } from '../dist/workflow-definitions/schemas/workflow-definition.schema.js';
import { DynamicFormValidatorService } from '../dist/form-definitions/dynamic-form-validator.service.js';
import { buildDepartmentAncestorMap, canActorAccessForm } from '../dist/requests/form-access-scope.helper.js';
import { APPROVAL_HANDLE_PERMISSION } from '../dist/roles/permission-registry.js';
import { AssigneeResolverService } from '../dist/workflow-runtime/assignee-resolver.service.js';
import { WorkflowRuntimeService } from '../dist/workflow-runtime/workflow-runtime.service.js';
import { evaluateWorkflowCondition } from '../dist/workflow-runtime/condition-evaluator.service.js';
import { RequestActorContextService } from '../dist/requests/request-actor-context.service.js';

const { EJSON } = mongoose.mongo.BSON;
const { ObjectId } = mongoose.Types;
const compiler = new BpmnWorkflowCompilerService(new WorkflowGraphValidatorService());
const formValidator = new DynamicFormValidatorService();
const legacyTypes = new Set(['ROLE', 'ROLE_IN_REQUESTER_DEPARTMENT']);
const migrationName = 'workflow-role-assignees-v1';
const journalName = 'workflow_assignee_migrations';
const id = (value) => value == null ? '' : String(value);
const indexById = (items) => new Map(items.map((item) => [id(item._id), item]));
const unique = (items) => [...new Set(items)].sort();
const sameIds = (left, right) => JSON.stringify(unique(left.map(id))) === JSON.stringify(unique(right.map(id)));
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || Object.getPrototypeOf(value) !== Object.prototype) return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
}
const exact = (left, right) => EJSON.stringify(canonical(left), { relaxed: false }) === EJSON.stringify(canonical(right), { relaxed: false });
const ruleOf = (step) => step.type === 'APPROVAL' ? step.assigneeRule
  : step.type === 'ACTION' && step.actionConfig?.actionType === 'SEND_NOTIFICATION' ? step.actionConfig.assigneeRule : undefined;
const legacySteps = (steps) => steps.filter((step) => legacyTypes.has(ruleOf(step)?.type));
const metadataKey = (row, stepKey) => JSON.stringify([row.code, row.version, stepKey]);
const approvedMapping = new URL('./workflow-role-assignee-mapping.json', import.meta.url);
const fingerprint = (data) => createHash('sha256').update(EJSON.stringify(canonical(data), { relaxed: false })).digest('hex');

// The compiler validates both documents. This rewrite only touches assignee attributes, leaving
// whitespace, XML entities, layout, conditions, deadlines and all unrelated metadata byte-for-byte.
export function patchAssignees(xml, replacements) {
  const prefixes = new Set();
  for (const match of xml.matchAll(/\bxmlns:([\w.-]+)\s*=\s*(["'])([^"']*)\2/g)) {
    if (match[3] === WORKFLOW_BPMN_EXTENSION_NAMESPACE) prefixes.add(match[1]);
  }
  const seen = new Set();
  const result = xml.replace(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[^]*?\?>|<([\w.-]+):(approval|action)\b(?:[^>"']|"[^"]*"|'[^']*')*>/g, (tag, prefix, kind) => {
    if (!prefixes.has(prefix)) return tag;
    const attributes = new Map([...tag.matchAll(/\s+([\w.-]+)\s*=\s*(["'])([\s\S]*?)\2/g)].map((match) => [match[1], match[3]]));
    const key = attributes.get('stepKey')?.trim().toUpperCase();
    const replacement = replacements.get(key);
    if (!replacement) return tag;
    if (seen.has(key) || replacement.kind !== kind || attributes.get('assigneeRuleType') !== replacement.before.type) {
      throw new Error(`Metadata BPMN không khớp tại bước ${key}.`);
    }
    const roles = attributes.get('roleIds')?.split(',').map((role) => role.trim()).filter(Boolean) ?? [];
    if (!sameIds(roles, replacement.before.roleIds ?? [])) throw new Error(`Role trong BPMN không khớp tại bước ${key}.`);
    seen.add(key);
    const { after } = replacement;
    const next = ` assigneeRuleType="${after.type}" positionIds="${after.positionIds.join(',')}"`
      + (after.departmentId ? ` departmentId="${after.departmentId}"` : '');
    // Match quoted attributes as units so text in values cannot be mistaken for an attribute.
    return tag.replace(/\s+([\w.-]+)\s*=\s*(["'])([\s\S]*?)\2/g, (part, name) =>
      name === 'assigneeRuleType' ? next : ['roleIds', 'positionIds', 'departmentId', 'userIds'].includes(name) ? '' : part);
  });
  if (seen.size !== replacements.size) throw new Error('Không tìm thấy đầy đủ bước cần chuyển đổi trong BPMN.');
  return result;
}

async function readInventory(db, session) {
  const read = (name, projection) => db.collection(name).find({}, { projection, session }).toArray();
  // A MongoDB transaction cannot execute requests in parallel on its session.
  const forms = await read('form_definitions');
  const workflows = await read('workflow_definitions');
  const roles = await read('roles', { key: 1, name: 1, isActive: 1, permissionKeys: 1 });
  const users = await read('users', { employeeId: 1, isActive: 1, roleIds: 1 });
  const employees = await read('employees', { employeeCode: 1, fullName: 1, departmentId: 1, workUnitId: 1, positionId: 1, isActive: 1 });
  const departments = await read('departments', { code: 1, name: 1, isActive: 1, parentId: 1 });
  const positions = await read('positions', { code: 1, name: 1, isActive: 1 });
  const assignments = await read('department_positions', { departmentId: 1, positionId: 1 });
  const journal = await db.collection(journalName).find({ migration: migrationName }, { session }).toArray();
  const staff = indexById(employees);
  const rolesById = indexById(roles);
  const people = users.filter((user) => user.isActive === true).flatMap((user) => {
    const employee = staff.get(id(user.employeeId));
    if (user.employeeId && employee?.isActive !== true) return [];
    const activeRoles = (user.roleIds ?? []).map((role) => rolesById.get(id(role))).filter((role) => role?.isActive === true);
    return [{ user, employee, activeRoles, canApprove: activeRoles.some((role) => role.permissionKeys?.includes(APPROVAL_HANDLE_PERMISSION)) }];
  });
  return { forms, workflows, rolesById, people, positions: indexById(positions), departments: indexById(departments),
    assignments: new Set(assignments.map((item) => `${item.departmentId}:${item.positionId}`)),
    ancestors: buildDepartmentAncestorMap(departments), journal };
}

function recipients(rule, kind, inventory, requester) {
  const approval = kind === 'approval';
  const scoped = ['ROLE_IN_REQUESTER_DEPARTMENT', 'POSITION_IN_REQUESTER_DEPARTMENT'].includes(rule.type);
  const roleIds = new Set((rule.roleIds ?? []).map(id));
  const positions = new Set((rule.positionIds ?? []).map(id));
  return inventory.people.filter((person) => {
    if (approval && (!person.employee || !person.canApprove)) return false;
    if (scoped && (!person.employee || (requester && id(person.employee.departmentId) !== id(requester.employee.departmentId)))) return false;
    if (legacyTypes.has(rule.type)) return person.activeRoles.some((role) => roleIds.has(id(role._id)));
    if (!person.employee || !positions.has(id(person.employee.positionId))) return false;
    return rule.type !== 'POSITION_IN_DEPARTMENT' || id(person.employee.departmentId) === id(rule.departmentId);
  });
}

function runtimeRule(rule) {
  return {
    ...rule,
    ...(rule.roleIds ? { roleIds: rule.roleIds.map((key) => new ObjectId(id(key))) } : {}),
    ...(rule.positionIds ? { positionIds: rule.positionIds.map((key) => new ObjectId(id(key))) } : {}),
    ...(rule.userIds ? { userIds: rule.userIds.map((key) => new ObjectId(id(key))) } : {}),
    ...(rule.departmentId ? { departmentId: new ObjectId(id(rule.departmentId)) } : {}),
  };
}

async function resolvePopulation(services, rule, kind, inventory, session) {
  const scoped = ['ROLE_IN_REQUESTER_DEPARTMENT', 'POSITION_IN_REQUESTER_DEPARTMENT'].includes(rule.type);
  const snapshots = scoped
    ? [...inventory.departments.values()].map((department) => ({ departmentId: department._id }))
    : [{}];
  const matched = new Set();
  for (const requesterSnapshot of snapshots) {
    const resolved = await resolveStep(services, { requesterSnapshot }, rule, kind, session);
    for (const person of resolved) matched.add(id(person.userId));
  }
  return inventory.people.filter(({ user }) => matched.has(id(user._id)));
}

function resolveStep(services, request, rule, kind, session) {
  return kind === 'approval'
    ? services.assignees.resolveCandidates(request, runtimeRule(rule), session)
    : services.assignees.resolveNotificationRecipients(request, runtimeRule(rule), session);
}

function describePeople(people, inventory) {
  return people.map(({ user, employee }) => ({
    accountId: id(user._id),
    employeeCode: employee?.employeeCode ?? null,
    fullName: employee?.fullName ?? null,
    department: inventory.departments.get(id(employee?.departmentId))?.code ?? null,
    departmentName: inventory.departments.get(id(employee?.departmentId))?.name ?? null,
    position: inventory.positions.get(id(employee?.positionId))?.code ?? null,
    positionName: inventory.positions.get(id(employee?.positionId))?.name ?? null,
  })).sort((left, right) => (left.employeeCode ?? left.accountId).localeCompare(right.employeeCode ?? right.accountId));
}

function uniqueCode(items, code, label) {
  const matching = [...items.values()].filter((item) => item.code === code && item.isActive === true);
  if (matching.length !== 1) throw new Error(`Không xác định được một ${label} đang hoạt động cho mã ${code ?? '(trống)'}.`);
  return id(matching[0]._id);
}

function proposedRule(before, kind, oldPeople, inventory, override) {
  const codes = override?.positionCodes;
  if (override && (!Array.isArray(codes) || !codes.length || codes.some((code) => typeof code !== 'string')
    || unique(codes).length !== codes.length || typeof override.reason !== 'string' || !override.reason.trim())) {
    throw new Error('Mapping xác nhận cần positionCodes duy nhất và lý do nghiệp vụ.');
  }
  const positionIds = override
    ? codes.map((code) => uniqueCode(inventory.positions, code, 'chức danh'))
    : unique(oldPeople.map(({ employee }) => id(employee?.positionId)));
  if (!positionIds.length || positionIds.some((key) => inventory.positions.get(key)?.isActive !== true)) {
    throw new Error('Thiếu chức danh đang hoạt động cho người đang được phân công.');
  }
  const result = { type: 'POSITION', positionIds, includeInactive: before.includeInactive ?? false };
  if (kind === 'approval') {
    if (override?.departmentCode) throw new Error('Quy tắc phê duyệt mới giữ phạm vi của vai trò cũ, không hỗ trợ phòng ban cố định.');
    if (before.type === 'ROLE_IN_REQUESTER_DEPARTMENT') result.type = 'POSITION_IN_REQUESTER_DEPARTMENT';
    return result;
  }
  const departments = unique(oldPeople.map(({ employee }) => id(employee?.departmentId)));
  const departmentId = override
    ? uniqueCode(inventory.departments, override.departmentCode, 'phòng ban')
    : departments.length === 1 ? departments[0] : '';
  if (inventory.departments.get(departmentId)?.isActive !== true) {
    throw new Error('Cần xác nhận một phòng ban nhận thông báo đang hoạt động.');
  }
  if (positionIds.some((positionId) => !inventory.assignments.has(`${departmentId}:${positionId}`))) {
    throw new Error('Có chức danh chưa được gán cho phòng ban nhận thông báo.');
  }
  return { ...result, type: 'POSITION_IN_DEPARTMENT', departmentId };
}

async function analyzeStep(step, form, inventory, override, services, session) {
  const before = ruleOf(step);
  const kind = step.type === 'APPROVAL' ? 'approval' : 'action';
  const result = { stepKey: step.stepKey, name: step.name, kind, before: { type: before.type, roleIds: (before.roleIds ?? []).map(id),
    roles: (before.roleIds ?? []).map((key) => inventory.rolesById.get(id(key))?.key ?? id(key)) } };
  const oldPeople = recipients(before, kind, inventory);
  result.before.recipients = describePeople(oldPeople, inventory);
  try {
    const after = proposedRule(before, kind, oldPeople, inventory, override);
    const newPeople = recipients(after, kind, inventory);
    result.after = { ...after, positions: after.positionIds.map((key) => inventory.positions.get(key).code),
      positionNames: after.positionIds.map((key) => inventory.positions.get(key).name),
      ...(after.departmentId ? { department: inventory.departments.get(after.departmentId).code } : {}),
      ...(after.departmentId ? { departmentName: inventory.departments.get(after.departmentId).name } : {}),
      scope: after.type === 'POSITION' ? 'Toàn công ty' : after.type === 'POSITION_IN_REQUESTER_DEPARTMENT' ? 'Phòng ban của người gửi' : 'Phòng ban cố định',
      recipients: [] };
    result.excludedWithoutApprovalPermission = kind === 'approval'
      ? describePeople(inventory.people.filter((person) => !person.canApprove &&
          after.positionIds.includes(id(person.employee?.positionId))), inventory)
      : [];
    const peopleIds = (people) => people.map(({ user }) => user._id);
    const samePeople = sameIds(peopleIds(oldPeople), peopleIds(newPeople));
    const scoped = before.type === 'ROLE_IN_REQUESTER_DEPARTMENT';
    const requesters = inventory.people.filter(({ employee }) => employee && canActorAccessForm(form.settings, {
      departmentId: employee.departmentId, workUnitId: employee.workUnitId,
      positionCode: inventory.positions.get(id(employee.positionId))?.code,
    }, inventory.ancestors));
    const oldRuntime = await resolvePopulation(services, before, kind, inventory, session);
    const newRuntime = await resolvePopulation(services, after, kind, inventory, session);
    result.before.recipients = describePeople(oldRuntime, inventory);
    result.after.recipients = describePeople(newRuntime, inventory);
    result.recipientDiff = {
      removed: describePeople(oldRuntime.filter(({ user }) => !newRuntime.some((person) => id(person.user._id) === id(user._id))), inventory),
      added: describePeople(newRuntime.filter(({ user }) => !oldRuntime.some((person) => id(person.user._id) === id(user._id))), inventory),
    };
    if (!newRuntime.length) throw new Error('Resolver không tìm được người nhận đủ điều kiện cho cấu hình mới.');
    if (!sameIds(peopleIds(oldRuntime), peopleIds(oldPeople)) || !sameIds(peopleIds(newRuntime), peopleIds(newPeople))) {
      throw new Error('Tập người nhận mô phỏng không khớp với resolver thực tế.');
    }
    const forRequester = (people, requester, rule) => people.filter((person) =>
      (rule.type !== 'POSITION_IN_REQUESTER_DEPARTMENT' && rule.type !== 'ROLE_IN_REQUESTER_DEPARTMENT'
        || id(person.employee.departmentId) === id(requester.employee.departmentId))
      && (kind !== 'approval' || step.allowSelfApproval === true || id(person.user._id) !== id(requester.user._id)));
    if (kind === 'approval' || scoped) {
      const gaps = requesters.filter((requester) => {
        const afterUsers = forRequester(newPeople, requester, after);
        const beforeUsers = forRequester(oldPeople, requester, before);
        return !afterUsers.length && (beforeUsers.length || scoped);
      });
      result.requesterCoverage = { checked: requesters.length, withoutNewEligibleRecipient: gaps.length,
        affectedRequesters: describePeople(gaps, inventory) };
      if (gaps.length) {
        for (const { user, employee } of gaps) {
          const context = { requesterUserId: user._id, requesterSnapshot: { departmentId: employee.departmentId } };
          const original = await resolveStep(services, context, before, kind, session);
          const proposed = await resolveStep(services, context, after, kind, session);
          if (proposed.length || !scoped && !original.length) {
            throw new Error('Sai khác khi dùng resolver để kiểm chứng người gửi bị ảnh hưởng.');
          }
        }
        result.warning = 'Có người đủ phạm vi biểu mẫu nhưng không còn người xử lý khi bước này được thực thi.';
      }
    }
    if (!override) {
      if (scoped && kind === 'action') throw new Error('Quy tắc cũ phụ thuộc phòng ban người gửi; cần xác nhận chuyển sang phòng ban cố định.');
      if (!samePeople) throw new Error('Danh sách người nhận thay đổi; cần xác nhận theo trách nhiệm nghiệp vụ.');
      if (after.positionIds.length !== 1 || result.before.roleIds.length !== 1) {
        throw new Error('Có nhiều chức danh/vai trò phù hợp; cần chọn theo trách nhiệm của bước.');
      }
      if (kind === 'approval' && !requesters.length) {
        throw new Error('Chưa có dữ liệu người gửi đủ điều kiện để kiểm tra phạm vi phân công.');
      }
    }
    result.status = 'READY';
    result.reason = override?.reason ?? 'Một chức danh duy nhất và tập tài khoản đủ điều kiện hiện tại tương đương.';
  } catch (error) {
    result.status = 'REVIEW';
    result.reason = error.message;
  }
  return result;
}

function routingChange(source, compiled, decisions) {
  const replacements = new Map(decisions.map((decision) => {
    const step = source.steps.find((candidate) => candidate.stepKey === decision.stepKey);
    return [decision.stepKey, { kind: decision.kind, before: ruleOf(step), after: decision.after }];
  }));
  const xml = patchAssignees(source.bpmnXml, replacements);
  const compareRule = (step, after) => {
    const next = { type: after.type, positionIds: after.positionIds.map((key) => new ObjectId(key)), includeInactive: after.includeInactive };
    if (after.departmentId) next.departmentId = new ObjectId(after.departmentId);
    return step.type === 'APPROVAL' ? { ...step, assigneeRule: next } : { ...step, actionConfig: { ...step.actionConfig, assigneeRule: next } };
  };
  const replaceRules = (steps) => steps.map((step) => {
    const replacement = replacements.get(step.stepKey);
    return replacement ? compareRule(step, replacement.after) : step;
  });
  // Verify against the same compiler and preserve the stored values of fields outside routing.
  return {
    xml, steps: replaceRules(source.steps),
    assertCompiled(next) {
      if (compiled.startStepKey !== next.startStepKey || !exact(next.steps, replaceRules(compiled.steps)) || legacySteps(next.steps).length) {
        throw new Error('BPMN sau chuyển đổi thay đổi cấu hình ngoài quy tắc phân công hoặc vẫn còn ROLE.');
      }
    },
  };
}

function getOverrides(mapping) {
  if (!Array.isArray(mapping)) throw new Error('File mapping phải là mảng.');
  const overrides = new Map();
  for (const entry of mapping) {
    if (!entry || typeof entry.code !== 'string' || !Number.isInteger(entry.version) || typeof entry.stepKey !== 'string') {
      throw new Error('Mapping cần code, version và stepKey của đúng phiên bản Workflow.');
    }
    const key = metadataKey(entry, entry.stepKey);
    if (overrides.has(key)) throw new Error(`Mapping bị trùng cho ${key}.`);
    overrides.set(key, entry);
  }
  return overrides;
}

async function planMigration(connection, services, mapping, session) {
  const db = connection.db;
  const inventory = await readInventory(db, session);
  const forms = indexById(inventory.forms);
  const overrides = getOverrides(mapping);
  const applied = new Map(inventory.journal.filter((row) => row.status === 'APPLIED').map((row) => [id(row.sourceId), row]));
  const rows = [];
  const operations = [];
  for (const source of inventory.workflows.sort((a, b) => a.code.localeCompare(b.code) || a.version - b.version)) {
    const form = forms.get(id(source.formDefinitionId));
    const row = { id: id(source._id), code: source.code, name: source.name, version: source.version, status: source.status,
      form: form ? { code: form.code, name: form.name, version: form.version, status: form.status } : null,
      steps: [], outcome: 'UNCHANGED', reasons: [], checks: [] };
    rows.push(row);
    const mark = applied.get(row.id);
    const storedLegacy = legacySteps(source.steps ?? []);
    if (mark && (mark.targetId.toString() !== row.id || !storedLegacy.length)) {
      for (const { stepKey } of mark.changes ?? []) overrides.delete(metadataKey(source, stepKey));
      row.outcome = 'ALREADY_APPLIED';
      row.reasons.push(`Đã chuyển đổi trong lượt ${mark.runId}.`);
      continue;
    }
    if (!form || !source.bpmnXml) {
      row.outcome = 'REVIEW';
      row.reasons.push(!form ? 'Thiếu biểu mẫu liên kết.' : 'Thiếu BPMN XML.');
      continue;
    }
    const compiled = compiler.compile(source.bpmnXml, form.fields, { mode: 'draft' });
    const sourceSteps = compiled.compiled?.steps ?? source.steps ?? [];
    const legacy = legacySteps(sourceSteps);
    for (const step of sourceSteps) {
      const key = metadataKey(source, step.stepKey);
      const configured = overrides.get(key);
      const rule = ruleOf(step);
      if (!configured || !rule || legacyTypes.has(rule.type)) continue;
      try {
        const kind = step.type === 'APPROVAL' ? 'approval' : 'action';
        const desired = proposedRule({ type: 'ROLE' }, kind, [], inventory, configured);
        if (rule.type === desired.type && id(rule.departmentId) === id(desired.departmentId)
          && !rule.roleIds?.length && sameIds(rule.positionIds ?? [], desired.positionIds)) overrides.delete(key);
      } catch {
        // Leave a mismatched mapping unconsumed so Apply fails safely.
      }
    }
    for (const step of legacy) {
      const key = metadataKey(source, step.stepKey);
      const override = overrides.get(key);
      overrides.delete(key);
      row.steps.push(await analyzeStep(step, form, inventory, override, services, session));
    }
    if (!legacy.length && !storedLegacy.length) {
      if (!compiled.valid) row.checks = compiled.errors.map(({ message }) => message);
      continue;
    }
    if (!['DRAFT', 'PUBLISHED'].includes(source.status)) {
      row.outcome = 'HISTORICAL';
      row.reasons.push('Phiên bản lưu trữ/ngưng hoạt động được giữ làm lịch sử.');
      continue;
    }
    row.outcome = 'REVIEW';
    if (mark) row.reasons.push('Bản từng migration đã được sửa lại thành ROLE, cần kiểm tra thủ công.');
    if (!['DRAFT', 'PUBLISHED'].includes(form.status) || source.status === 'PUBLISHED' && form.status !== 'PUBLISHED') {
      row.reasons.push('Trạng thái biểu mẫu không phù hợp với phiên bản Workflow.');
    }
    if (source.status === 'PUBLISHED') {
      const otherDraft = inventory.workflows.find((item) => item.status === 'DRAFT' &&
        (item.code === source.code || id(item.formDefinitionId) === id(source.formDefinitionId)));
      if (otherDraft) row.reasons.push(`Đã có ${otherDraft.code} v${otherDraft.version} DRAFT; ưu tiên xử lý bản nháp này thay vì tạo thêm phiên bản.`);
      if (inventory.workflows.some((item) => item.code === source.code && item.version > source.version)) {
        row.reasons.push('Nguồn PUBLISHED không phải phiên bản mới nhất của mã Workflow.');
      }
      const prior = inventory.journal.find((item) => item.status === 'APPLIED' && id(item.targetId) === row.id);
      if (prior) row.reasons.push('Phiên bản tạo bởi migration trước đó đã trở lại ROLE; cần kiểm tra thủ công.');
    } else if (!Number.isInteger(source.__v) || await db.collection('requests').findOne({ workflowDefinitionId: source._id }, { projection: { _id: 1 }, session })) {
      row.reasons.push('Bản nháp thiếu revision hoặc được phiếu tham chiếu; cần xử lý thủ công.');
    }
    if (!compiled.valid) row.reasons.push(...compiled.errors.map(({ message }) => message));
    if (legacy.some((step) => (ruleOf(step).userIds?.length ?? 0) > 0 || (ruleOf(step).positionIds?.length ?? 0) > 0
      || ruleOf(step).departmentId)) {
      row.reasons.push('Bước ROLE chứa thêm thuộc tính phân công khác; cần kiểm tra thủ công.');
    }
    if (source.startStepKey !== compiled.compiled?.startStepKey || legacy.length !== storedLegacy.length
      || legacy.some((step) => {
        const stored = storedLegacy.find((entry) => entry.stepKey === step.stepKey && entry.type === step.type);
        return !stored || ruleOf(stored).type !== ruleOf(step).type || !sameIds(ruleOf(stored).roleIds ?? [], ruleOf(step).roleIds ?? []);
      })) row.reasons.push('BPMN và cấu hình đã biên dịch trong DB không khớp.');
    if (row.steps.some((step) => step.status !== 'READY')) row.reasons.push('Có bước cần xác nhận nghiệp vụ.');
    if (!compiled.valid || !row.steps.length || row.steps.some((step) => step.status !== 'READY')) continue;
    try {
      const target = routingChange(source, compiled.compiled, row.steps);
      const next = compiler.compileOrThrow(target.xml, form.fields, { mode: 'draft' });
      target.assertCompiled(next);
      await services.definitions.assertApprovalStepAssigneesAuthorized(target.steps, session);
      await services.definitions.assertNotificationRecipientsValid(target.steps, session);
      formValidator.assertDefinitionValid(form.fields, form.settings);
      target.assertCompiled(compiler.compileOrThrow(target.xml, form.fields));
      const nextVersion = source.status === 'DRAFT' ? source.version : source.version + 1;
      await new services.workflow({ ...source, version: nextVersion, status: 'DRAFT', startStepKey: next.startStepKey,
        steps: target.steps, bpmnXml: target.xml }).validate();
      row.targetVersion = source.status === 'PUBLISHED' && inventory.workflows.some((item) => item.code === source.code && item.version > source.version)
        ? undefined : nextVersion;
      row.checks = ['BPMN, schema và cấu hình người nhận hợp lệ', 'Các trường ngoài quy tắc phân công được giữ nguyên'];
      row.validatedProposal = true;
      // Coverage gaps are advisory for explicitly approved mappings stored as drafts.
      // Unknown mappings and validation errors still stay out of the write plan.
      if (row.steps.some((step) => step.warning && !mapping.some((entry) =>
        metadataKey(entry, entry.stepKey) === metadataKey(source, step.stepKey)))) {
        row.reasons.push('Cần xác nhận mapping của bước có cảnh báo thiếu người xử lý.');
      }
      if (row.reasons.length) continue;
      row.outcome = source.status === 'DRAFT' ? 'UPDATE_DRAFT' : 'CREATE_DRAFT_VERSION';
      operations.push({ source, form, row, target, sourceFingerprint: fingerprint(source), formFingerprint: fingerprint(form) });
    } catch (error) {
      row.reasons.push(error.getResponse?.()?.message ?? error.message);
    }
  }
  // Stale signed-off mappings must never be applied to a differently named or newly edited step.
  const unusedMappings = [...overrides.values()].map(({ code, version, stepKey }) => ({ code, version, stepKey }));
  const formRows = inventory.forms.map((form) => ({
    code: form.code, name: form.name, version: form.version, status: form.status, fields: form.fields?.length ?? 0,
    workflows: inventory.workflows.filter((workflow) => id(workflow.formDefinitionId) === id(form._id))
      .map(({ code, version }) => `${code} v${version}`),
  }));
  const targets = rows.flatMap((row) => row.steps.flatMap(({ after }) => after ? [after] : []));
  const directory = [
    ...unique(targets.flatMap((target) => target.positionIds)).map((key) => ({
      kind: 'Chức danh', id: key, code: inventory.positions.get(key).code, name: inventory.positions.get(key).name,
    })),
    ...unique(targets.flatMap((target) => target.departmentId ? [target.departmentId] : [])).map((key) => ({
      kind: 'Phòng ban', id: key, code: inventory.departments.get(key).code, name: inventory.departments.get(key).name,
    })),
  ];
  return { inventory, operations, report: { migration: migrationName, database: db.databaseName, forms: formRows, workflows: rows, directory, unusedMappings } };
}

function models(connection) {
  const model = (name) => connection.model(name, new mongoose.Schema({}, {
    collection: name, strict: false, strictQuery: false, autoIndex: false, autoCreate: false,
  }));
  const workflow = connection.model('MigrationWorkflowDefinition', WorkflowDefinitionSchema);
  const [requests, roles, positions, users, departments, employees] = ['requests', 'roles', 'positions', 'users', 'departments', 'employees'].map(model);
  const departmentPositions = model('department_positions');
  const definitions = new WorkflowDefinitionsService(workflow, model('form_definitions'), requests,
    roles, positions, users, departments, employees,
    compiler, undefined, connection, departmentPositions);
  const assignees = new AssigneeResolverService(users, employees, roles, departments, positions, departmentPositions);
  const actors = new RequestActorContextService(users, employees, departments, positions, requests);
  const runtime = new WorkflowRuntimeService(undefined, undefined, assignees, undefined, undefined, undefined);
  return { workflow, definitions, assignees, actors, runtime };
}

function scenarioValues(steps) {
  const cases = new Map();
  for (const { condition } of steps) {
    if (condition?.source !== 'FORM_FIELD') continue;
    if (typeof condition.value === 'number') {
      cases.set(condition.fieldKey, [condition.value - 1, condition.value, condition.value + 1]);
    } else if (typeof condition.value === 'string' && ['EQUALS', 'NOT_EQUALS'].includes(condition.operator)) {
      cases.set(condition.fieldKey, [condition.value, 'Giá trị khác để kiểm tra nhánh']);
    }
  }
  return [...cases].reduce((samples, [key, values]) =>
    samples.flatMap((sample) => values.map((value) => ({ ...sample, [key]: value }))), [{}]);
}

async function previewDemo(plan, services, employeeCode) {
  const { inventory } = plan;
  const demo = { employeeCode, workflows: [] };
  const matched = inventory.people.filter(({ employee }) => employee?.employeeCode === employeeCode);
  if (matched.length !== 1) return { ...demo, error: 'Không xác định được một tài khoản và hồ sơ nhân viên đang hoạt động.' };
  const actor = await services.actors.resolve(id(matched[0].user._id));
  const request = { requesterUserId: actor.userId, requesterSnapshot: actor.requesterSnapshot };
  demo.requester = describePeople(matched, inventory)[0];
  demo.directManager = actor.autoFillProfile.directManagerName ?? null;
  const permitted = (person) => inventory.people.find(({ user }) => id(user._id) === id(person.userId));
  const toPeople = (resolved) => describePeople(resolved.map(permitted).filter(Boolean), inventory);

  for (const source of inventory.workflows) {
    const row = plan.report.workflows.find((item) => item.id === id(source._id));
    const form = inventory.forms.find((item) => id(item._id) === id(source.formDefinitionId));
    if (!form || !source.steps?.length) continue;
    const formAccess = canActorAccessForm(form.settings, actor.requesterSnapshot, inventory.ancestors);
    const report = { code: source.code, name: source.name, version: source.version, status: source.status,
      targetVersion: row.targetVersion, usesProposal: row.validatedProposal === true, outcome: row.outcome,
      formAccess, steps: [], paths: [] };
    demo.workflows.push(report);
    try {
      const before = services.runtime.readSnapshot({ workflowSnapshot: source });
      const after = row.validatedProposal
        ? services.runtime.readSnapshot({ workflowSnapshot: { ...source,
            steps: routingChange(source, before, row.steps).steps } })
        : before;
      for (const step of after.steps) {
        const rule = ruleOf(step);
        if (!rule) continue;
        const initial = ruleOf(before.steps.find((item) => item.stepKey === step.stepKey));
        const kind = step.type === 'APPROVAL' ? 'approval' : 'action';
        const resolve = (candidate) => {
          // For self-approvable steps, the resolver's exclusion is disabled by omitting the requester ID.
          const context = kind === 'approval' && step.allowSelfApproval ? { requesterSnapshot: request.requesterSnapshot } : request;
          return resolveStep(services, context, candidate, kind);
        };
        const oldPeople = toPeople(await resolve(initial));
        const newPeople = initial === rule ? oldPeople : toPeople(await resolve(rule));
        report.steps.push({ stepKey: step.stepKey, name: step.name, before: initial.type, after: rule.type,
          sla: step.dueInHours, oldPeople, newPeople, warnings: !newPeople.length ? ['Resolver không tìm được người phù hợp.'] : [] });
      }
      const steps = new Map(after.steps.map((step) => [step.stepKey, step]));
      for (const formData of scenarioValues(after.steps)) {
        let next = after.startStepKey;
        let lastApprovalOutcome;
        const path = [];
        for (let hop = 0; next && hop < steps.size; hop++) {
          const step = steps.get(next);
          if (!step) throw new Error(`Thiếu bước ${next}.`);
          path.push(step.stepKey);
          if (step.type === 'END') break;
          if (step.type === 'CONDITION') {
            next = evaluateWorkflowCondition({ formData, requesterSnapshot: request.requesterSnapshot, lastApprovalOutcome }, step.condition)
              ? step.onTrueStepKey : step.onFalseStepKey;
          } else if (step.type === 'APPROVAL') {
            lastApprovalOutcome = 'APPROVED';
            next = step.onNextStepKey ?? step.onApproveStepKey;
          } else next = step.onNextStepKey;
        }
        report.paths.push({ formData, steps: path });
      }
    } catch (error) {
      report.error = error.getResponse?.()?.message ?? error.message;
    }
  }
  return demo;
}

function planKey(plan) {
  return fingerprint(plan.operations.map(({ row, sourceFingerprint, formFingerprint }) => ({
    id: row.id, targetVersion: row.targetVersion,
    steps: row.steps.map(({ stepKey, before, after, requesterCoverage }) => ({ stepKey, before, after, requesterCoverage })),
    sourceFingerprint, formFingerprint,
  })));
}

function exactFilter(doc) {
  return { _id: doc._id, status: doc.status, __v: doc.__v ?? { $exists: false }, updatedAt: doc.updatedAt ?? { $exists: false } };
}

function auditRecord(runId, target, action, date, steps, extra) {
  return {
    occurredAt: date, createdAt: date, requestId: runId, actor: { kind: 'SYSTEM', rolesAtTime: [] },
    action, description: action === 'WORKFLOW.ASSIGNEE_MIGRATION_ROLLED_BACK'
      ? 'Đã hoàn tác chuyển đổi cấu hình phân công.' : 'Đã chuyển cấu hình phân công quy trình từ vai trò sang chức danh.',
    resource: { type: 'WORKFLOW_DEFINITION', id: id(target._id), code: target.code, name: target.name },
    outcome: 'SUCCESS', metadata: { source: migrationName, steps, ...extra },
  };
}

async function writeProtected(path, data) {
  await mkdir(dirname(resolve(path)), { recursive: true });
  await writeFile(path, EJSON.stringify(data, { relaxed: false }, 2), { flag: 'wx', mode: 0o600 });
}

async function applyMigration(connection, services, plan, mapping, backupPath) {
  if (!plan.operations.length) return { applied: 0 };
  const db = connection.db;
  const runId = randomUUID();
  const items = plan.operations.map(({ source, target, row, sourceFingerprint, formFingerprint }) => ({
    source, sourceFingerprint, formFingerprint,
    targetId: row.outcome === 'UPDATE_DRAFT' ? source._id : new ObjectId(),
    targetVersion: row.targetVersion, changes: row.steps,
    newXml: target.xml, newSteps: target.steps,
  }));
  await writeProtected(backupPath, { migration: migrationName, database: db.databaseName, runId, items });
  const session = await connection.startSession();
  try {
    await session.withTransaction(async () => {
      const verified = await planMigration(connection, services, mapping, session);
      if (planKey(verified) !== planKey(plan)) throw new Error('Dữ liệu đã thay đổi. Hãy chạy dry-run lại.');
      const workflows = db.collection('workflow_definitions');
      const journal = db.collection(journalName);
      const actor = await db.collection('users').findOne({ _id: plan.actorId, isActive: true }, { projection: { roleIds: 1 }, session });
      const roles = actor ? await db.collection('roles').find({ _id: { $in: actor.roleIds ?? [] }, isActive: true },
        { projection: { permissionKeys: 1 }, session }).toArray() : [];
      const permissions = new Set(roles.flatMap((role) => role.permissionKeys ?? []));
      if (!actor || items.some(({ source }) => !permissions.has(source.status === 'DRAFT' ? 'WORKFLOW_BUILDER.UPDATE' : 'WORKFLOW_BUILDER.CREATE'))) {
        throw new Error('Tài khoản vận hành không còn đủ quyền tạo hoặc cập nhật Workflow.');
      }
      for (const item of items) {
        const { source, targetId, targetVersion, changes, newXml, newSteps } = item;
        const now = new Date();
        let written;
        if (source.status === 'DRAFT') {
          written = await workflows.findOneAndUpdate(exactFilter(source), {
            $set: { bpmnXml: newXml, steps: newSteps, updatedAt: now, updatedBy: plan.actorId },
            $inc: { __v: 1 },
          }, { returnDocument: 'after', session });
          if (!written) throw new Error(`Bản nháp ${source.code} đã thay đổi.`);
        } else {
          // Form reference lock matches WorkflowDefinitionsService.requireWorkflowForm.
          const form = await db.collection('form_definitions').updateOne(
            { _id: source.formDefinitionId, status: 'PUBLISHED' }, { $inc: { referenceRevision: 1 } }, { session },
          );
          if (form.matchedCount !== 1) throw new Error(`Biểu mẫu của ${source.code} đã thay đổi trạng thái.`);
          written = { _id: targetId, code: source.code, name: source.name, description: source.description ?? '',
            formDefinitionId: source.formDefinitionId, startStepKey: source.startStepKey, previousVersionId: source._id, version: targetVersion,
            status: 'DRAFT', bpmnXml: newXml, steps: newSteps, createdAt: now, updatedAt: now, createdBy: plan.actorId, updatedBy: plan.actorId, __v: 0 };
          await workflows.insertOne(written, { session });
        }
        const warnings = changes.filter(({ warning }) => warning).map(({ stepKey, warning, requesterCoverage }) => ({
          stepKey, message: warning, affectedRequesterCount: requesterCoverage.withoutNewEligibleRecipient,
        }));
        await journal.insertOne({
          _id: `${migrationName}:${source._id}:${runId}`, migration: migrationName, runId,
          sourceId: source._id, targetId, targetVersion, targetFingerprint: fingerprint(written),
          backupFingerprint: item.sourceFingerprint, changes: changes.map(({ stepKey }) => ({ stepKey })),
          status: 'APPLIED', appliedAt: now, warnings,
        }, { session });
        await db.collection('audit_logs').insertOne(auditRecord(runId, written, source.status === 'DRAFT' ? 'WORKFLOW.UPDATED' : 'WORKFLOW.CLONED',
          now, changes.map(({ stepKey, before, after }) => ({ stepKey, before: { type: before.type, roles: before.roles },
            after: { type: after.type, positions: after.positions, department: after.department ?? null } })),
          { sourceWorkflowDefinitionId: id(source._id), operatorUserId: id(plan.actorId), warnings }), { session });
      }
    });
  } finally {
    await session.endSession();
  }
  return { applied: items.length, runId, backup: resolve(backupPath) };
}

async function rollbackMigration(connection, path) {
  const db = connection.db;
  const backup = EJSON.parse(await readFile(path, 'utf8'));
  if (backup.migration !== migrationName || backup.database !== db.databaseName || !backup.runId || !Array.isArray(backup.items)) {
    throw new Error('Bản sao lưu không thuộc migration và cơ sở dữ liệu hiện tại.');
  }
  const session = await connection.startSession();
  try {
    return await session.withTransaction(async () => {
      const journal = db.collection(journalName);
      const entries = await journal.find({ migration: migrationName, runId: backup.runId }, { session }).toArray();
      if (entries.length !== backup.items.length) throw new Error('Nhật ký áp dụng không khớp bản sao lưu.');
      const workflows = db.collection('workflow_definitions');
      let rolledBack = 0;
      for (const item of backup.items) {
        const entry = entries.find((row) => id(row.sourceId) === id(item.source._id) && id(row.targetId) === id(item.targetId));
        if (!entry || entry.backupFingerprint !== fingerprint(item.source)) throw new Error('Nội dung bản sao lưu không khớp nhật ký.');
        if (entry.status === 'ROLLED_BACK') continue;
        const target = await workflows.findOne({ _id: entry.targetId }, { session });
        if (!target || target.status !== 'DRAFT' || fingerprint(target) !== entry.targetFingerprint
          || await db.collection('requests').findOne({ workflowDefinitionId: target._id }, { projection: { _id: 1 }, session })
          || await workflows.findOne({ previousVersionId: target._id }, { projection: { _id: 1 }, session })) {
          throw new Error('Bản nháp đã thay đổi, phát hành, có phiên bản kế tiếp hoặc được tham chiếu. Hủy rollback để bảo toàn dữ liệu.');
        }
        const now = new Date();
        if (id(item.source._id) === id(target._id)) {
          const before = item.source;
          await workflows.updateOne(exactFilter(target), {
            $set: { bpmnXml: before.bpmnXml, steps: before.steps, updatedAt: now, ...(before.updatedBy && { updatedBy: before.updatedBy }) },
            ...(!before.updatedBy && { $unset: { updatedBy: '' } }),
            $inc: { __v: 1 },
          }, { session });
        } else {
          await workflows.deleteOne(exactFilter(target), { session });
        }
        await journal.updateOne({ _id: entry._id, status: 'APPLIED' }, { $set: { status: 'ROLLED_BACK', rolledBackAt: now } }, { session });
        await db.collection('audit_logs').insertOne(auditRecord(backup.runId, target, 'WORKFLOW.ASSIGNEE_MIGRATION_ROLLED_BACK', now, [], {}), { session });
        rolledBack++;
      }
      return { rolledBack, runId: backup.runId };
    });
  } finally {
    await session.endSession();
  }
}

function makeMarkdown(report) {
  const cell = (value) => String(value ?? '—').replaceAll('|', '\\|').replace(/[\r\n]+/g, ' ');
  const line = (...values) => `| ${values.map(cell).join(' | ')} |`;
  const statusLabel = {
    UNCHANGED: 'Giữ nguyên', HISTORICAL: 'Phiên bản lịch sử', REVIEW: 'Cần xác nhận',
    ALREADY_APPLIED: 'Đã chuyển đổi', CREATE_DRAFT_VERSION: 'Tạo phiên bản nháp', UPDATE_DRAFT: 'Cập nhật bản nháp',
  };
  const roster = (people) => !people.length ? '0 người'
    : `${people.length} người · ${people.map((item) => item.employeeCode
      ? `${item.employeeCode} – ${item.fullName ?? '—'} (${item.positionName ?? '—'}, ${item.departmentName ?? '—'})`
      : 'Tài khoản không có hồ sơ nhân viên').join('; ')}`;
  const workflowRows = report.workflows.flatMap((row) => {
    const context = [`${row.code} v${row.version} · ${row.status}`, row.form ? `${row.form.code} v${row.form.version}` : '—'];
    const next = statusLabel[row.outcome] + (row.targetVersion ? ` v${row.targetVersion}` : '');
    if (!row.steps.length) return [line(...context, '—', 'Không có ROLE', '—', next, [...row.reasons, ...row.checks].join(' '))];
    return row.steps.map(({ name, stepKey, before, after, reason, warning, requesterCoverage, recipientDiff, excludedWithoutApprovalPermission }) => line(...context, `${name} · ${stepKey}`,
      `${before.type} · ${before.roles.join(', ')} · ${roster(before.recipients)}`,
      after ? `${after.type} · ${after.scope} · ${[after.departmentName, ...after.positionNames].filter(Boolean).join(' / ')} · ${roster(after.recipients)}` : 'Chưa xác định',
      next, [reason, ...row.reasons, warning ? `${warning} ${roster(requesterCoverage.affectedRequesters)}.` : '',
        recipientDiff?.added.length ? `Thêm: ${roster(recipientDiff.added)}.` : '',
        recipientDiff?.removed.length ? `Bỏ: ${roster(recipientDiff.removed)}.` : '',
        excludedWithoutApprovalPermission?.length ? `Thiếu APPROVALS.HANDLE: ${roster(excludedWithoutApprovalPermission)}.` : '',
        after?.recipients.length ? 'Đã đối chiếu tập người nhận bằng resolver.' : '',
      ].filter(Boolean).join(' ')));
  });
  const demo = report.demo;
  const demoRows = !demo ? [] : demo.error ? ['## Mô phỏng', '', demo.error, ''] : [
    `## Mô phỏng ${demo.employeeCode} – ${demo.requester.fullName}`, '',
    `Quản lý trực tiếp theo hồ sơ hiện tại: **${demo.directManager ?? 'Chưa có'}**. Mô phỏng giả định các quyết định là phê duyệt và dùng resolver thật theo từng bước.`,
    '',
    ...demo.workflows.flatMap((item) => [
      `### ${item.name} · v${item.version} ${item.status}`, '',
      item.usesProposal
        ? `Phương án kiểm tra: cấu hình mới dự kiến${item.targetVersion ? ` cho v${item.targetVersion}` : ''}${item.outcome === 'REVIEW' ? ' (đang chờ xác nhận)' : ''}.`
        : 'Phương án kiểm tra: cấu hình hiện hành.',
      item.formAccess ? 'Hồ sơ mô phỏng khớp phạm vi sử dụng biểu mẫu.' : '**Hồ sơ mô phỏng ngoài phạm vi biểu mẫu.** Kết quả dưới đây chỉ mô tả định tuyến giả định.',
      ...(item.error ? [item.error] : []), '',
      '| Bước | Trước | Sau | SLA (giờ) | Kết quả |', '| --- | --- | --- | --- | --- |',
      ...item.steps.map((step) => line(step.name, `${step.before} · ${roster(step.oldPeople)}`, `${step.after} · ${roster(step.newPeople)}`, step.sla, step.warnings.join(' '))),
      '',
      ...item.paths.map((path) => `- ${Object.entries(path.formData).map(([field, value]) => `\`${field} = ${value}\``).join(', ') || 'Luồng thông thường'} → ${path.steps.join(' → ')}`),
      '',
    ]),
  ];
  return [
    '# Dry-run chuyển phân công Workflow từ vai trò sang chức danh', '',
    `MongoDB local **${report.database}** · ${report.forms.length} phiên bản biểu mẫu · ${report.workflows.length} phiên bản Workflow.`,
    'Cột sau thể hiện phương án dự kiến theo dữ liệu hiện tại. Với các dòng cần xác nhận, phương án chưa được đưa vào kế hoạch ghi.', '',
    '## Biểu mẫu', '',
    '| Biểu mẫu | Phiên bản | Trạng thái | Số trường | Workflow liên kết |',
    '| --- | --- | --- | --- | --- |',
    ...report.forms.map((form) => line(`${form.code} · ${form.name}`, form.version, form.status, form.fields, form.workflows.join(', '))), '',
    '## So sánh Workflow', '',
    '| Workflow | Biểu mẫu | Bước | Trước | Sau | Kết quả | Lý do |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...workflowRows, '',
    '## Kiểm tra cấu hình mới', '',
    ...report.workflows.flatMap((row) => row.validatedProposal
      ? [`- ${row.code} v${row.version}: ${row.checks.join('. ')}.`] : []),
    '',
    '## Phòng ban và chức danh được đối chiếu', '',
    '| Loại | Mã | Tên trong DB | ID |', '| --- | --- | --- | --- |',
    ...report.directory.map(({ kind, code, name, id: recordId }) => line(kind, code, name, recordId)), '',
    'Các phiên bản đã phát hành tiếp tục phục vụ phiếu hiện tại. Apply chỉ chuẩn bị bản nháp đã kiểm tra. Phát hành dùng quy trình chuẩn trong ứng dụng.',
    'Các cấu hình ROLE trên nguồn PUBLISHED được giữ nguyên cho đến khi phát hành bản thay thế. Phiên bản lưu trữ/ngưng hoạt động giữ cấu hình lịch sử.',
    `Fingerprint của kế hoạch ghi: \`${report.planKey}\`.`, '',
    ...demoRows,
  ].join('\n');
}

function localDatabaseUri(uri) {
  // Validate the authority before opening a socket. Direct connection also prevents following a replica-set member to a remote host.
  const parts = /^mongodb:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/([\w-]+)(?:\?[^#]*)?$/.exec(uri ?? '');
  if (!parts) throw new Error('MONGODB_URI phải chỉ đến một MongoDB loopback và chỉ rõ tên database.');
  return new URL(uri);
}

async function main() {
  const { values: args } = parseArgs({ options: {
    'dry-run': { type: 'boolean' }, apply: { type: 'boolean' }, rollback: { type: 'string' },
    mapping: { type: 'string' }, output: { type: 'string' }, backup: { type: 'string' }, 'demo-employee': { type: 'string' },
    'confirm-db': { type: 'string' }, 'confirm-plan': { type: 'string' }, 'actor-id': { type: 'string' },
  } });
  if ([args['dry-run'], args.apply, args.rollback].filter(Boolean).length > 1) throw new Error('Chỉ chọn một trong dry-run, apply hoặc rollback.');
  if (args['demo-employee'] && (args.apply || args.rollback)) throw new Error('Mô phỏng nhân viên chỉ chạy với dry-run.');
  const uri = localDatabaseUri(process.env.MONGODB_URI);
  if ((args.apply || args.rollback) && args['confirm-db'] !== uri.pathname.slice(1)) {
    throw new Error('Chế độ ghi cần --confirm-db đúng tên MongoDB local.');
  }
  if (args.apply && (!args.backup || !args['confirm-plan'] || !mongoose.isObjectIdOrHexString(args['actor-id']))) {
    throw new Error('Apply cần --backup, --confirm-plan lấy từ dry-run và --actor-id của tài khoản vận hành.');
  }
  const mapping = JSON.parse(await readFile(args.mapping ?? approvedMapping, 'utf8'));
  const connection = await mongoose.createConnection(uri.href, { autoCreate: false, autoIndex: false, directConnection: true,
    serverSelectionTimeoutMS: 5000 }).asPromise();
  try {
    if (args.rollback) {
      console.log(JSON.stringify(await rollbackMigration(connection, args.rollback), null, 2));
      return;
    }
    const services = models(connection);
    const plan = await planMigration(connection, services, mapping);
    plan.report.planKey = planKey(plan);
    if (args.apply) {
      if (!plan.operations.length && !plan.report.unusedMappings.length) {
        console.log(JSON.stringify({ applied: 0, workflowsRequiringReview: plan.report.workflows.filter((workflow) => workflow.outcome === 'REVIEW').length }));
        return;
      }
      if (plan.report.unusedMappings.length || args['confirm-plan'] !== plan.report.planKey) {
        throw new Error('Mapping thừa hoặc fingerprint không còn khớp. Hãy chạy dry-run lại.');
      }
      plan.actorId = new ObjectId(args['actor-id']);
      console.log(JSON.stringify(await applyMigration(connection, services, plan, mapping, args.backup), null, 2));
      return;
    }
    if (args['demo-employee']) plan.report.demo = await previewDemo(plan, services, args['demo-employee']);
    if (args.output) {
      await mkdir(dirname(resolve(args.output)), { recursive: true });
      await writeFile(`${args.output}.md`, makeMarkdown(plan.report), 'utf8');
      await writeFile(`${args.output}.json`, JSON.stringify(plan.report, null, 2), 'utf8');
    }
    console.log(makeMarkdown(plan.report));
    if (plan.report.unusedMappings.length) {
      console.error('Mapping không khớp bước hiện tại:', plan.report.unusedMappings);
      process.exitCode = 1;
    }
  } finally {
    await connection.close();
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    await main();
  } catch (error) {
    console.error(`Migration dừng: ${error.message.replace(/mongodb(?:\+srv)?:\/\/[^\s]+/gi, '[MongoDB URI]')}`);
    process.exitCode = 1;
  }
}
