import { Types } from 'mongoose';
import mongoose from 'mongoose';
import { BpmnWorkflowCompilerService } from '../dist/workflow-definitions/bpmn-workflow-compiler.service.js';
import { removeRetiredBpmnAttributes, withoutRetiredStepMetadata } from '../dist/workflow-definitions/retired-workflow-metadata.js';
import { withoutRetiredFormSettings } from '../dist/form-definitions/retired-form-settings.js';
import { WorkflowGraphValidatorService } from '../dist/workflow-definitions/workflow-graph-validator.service.js';

function parseArgs(argv) {
  const options = {
    dryRun: false,
    help: false,
    sourceUri: process.env.SOURCE_MONGODB_URI || '',
    apiUrl: process.env.DEPLOY_API_URL || '',
    email: process.env.DEPLOY_EMAIL || '',
    password: process.env.DEPLOY_PASSWORD || '',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--help' || arg === '-h') options.help = true;
    else if (arg === '--source-uri' && argv[i + 1]) options.sourceUri = argv[++i];
    else if (arg.startsWith('--source-uri=')) options.sourceUri = arg.slice('--source-uri='.length);
    else if (arg === '--api-url' && argv[i + 1]) options.apiUrl = argv[++i];
    else if (arg.startsWith('--api-url=')) options.apiUrl = arg.slice('--api-url='.length);
    else if (arg === '--email' && argv[i + 1]) options.email = argv[++i];
    else if (arg.startsWith('--email=')) options.email = arg.slice('--email='.length);
    else if (arg === '--password' && argv[i + 1]) options.password = argv[++i];
    else if (arg.startsWith('--password=')) options.password = arg.slice('--password='.length);
  }
  return options;
}

function printHelp() {
  console.log(`
Clone form_groups, form_definitions, and workflow_definitions from deploy to local MongoDB.

Usage (MongoDB URI mode):
  SOURCE_MONGODB_URI="mongodb+srv://..." node --env-file=.env ./scripts/clone-definitions-from-deploy.mjs [--dry-run]

Usage (Deploy HTTP API mode):
  node --env-file=.env ./scripts/clone-definitions-from-deploy.mjs --api-url https://your-deploy-api --email admin@example.com --password "..." [--dry-run]

Flags:
  --dry-run            Preview changes without modifying local DB
  --source-uri <uri>   Source MongoDB connection string (read-only)
  --api-url <url>      Deployed backend/frontend origin (appends /api if needed)
  --email <email>      Admin email on deployed environment
  --password <pass>    Admin password on deployed environment
`);
}

function normalizeApiBase(rawUrl) {
  const trimmed = rawUrl.trim().replace(/\/+$/, '');
  return trimmed.endsWith('/api') ? trimmed : `${trimmed}/api`;
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, options);
  const text = await response.text();
  let body;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { message: text };
  }
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} calling ${url}: ${body?.message || text}`);
  }
  return body;
}

async function fetchAllPages(basePath, headers) {
  const results = [];
  let page = 1;
  while (true) {
    const separator = basePath.includes('?') ? '&' : '?';
    const res = await fetchJson(`${basePath}${separator}page=${page}&limit=100`, { headers });
    const items = res?.data ?? [];
    results.push(...items);
    const totalPages = res?.pagination?.totalPages ?? 1;
    if (page >= totalPages || items.length === 0) break;
    page += 1;
  }
  return results;
}

async function loadFromApi({ apiUrl, email, password }) {
  if (!email || !password) {
    throw new Error('Cần truyền --email và --password (hoặc DEPLOY_EMAIL / DEPLOY_PASSWORD) khi clone qua API.');
  }
  const base = normalizeApiBase(apiUrl);
  const loginRes = await fetchJson(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const token = loginRes?.data?.accessToken ?? loginRes?.accessToken;
  if (!token) {
    throw new Error('Không lấy được accessToken từ API /auth/login.');
  }
  const headers = { Authorization: `Bearer ${token}` };

  const [groupsRes, wfRefRes, formRefRes, formSummaries, wfSummaries] = await Promise.all([
    fetchJson(`${base}/form-groups`, { headers }),
    fetchJson(`${base}/workflow-definitions/reference-data`, { headers }),
    fetchJson(`${base}/form-definitions/reference-data`, { headers }),
    fetchAllPages(`${base}/form-definitions`, headers),
    fetchAllPages(`${base}/workflow-definitions`, headers),
  ]);

  const [formDetails, wfDetails] = await Promise.all([
    Promise.all(formSummaries.map((item) => fetchJson(`${base}/form-definitions/${item.id}`, { headers }).then((r) => r.data))),
    Promise.all(wfSummaries.map((item) => fetchJson(`${base}/workflow-definitions/${item.id}`, { headers }).then((r) => r.data))),
  ]);

  const wfRef = wfRefRes?.data ?? wfRefRes ?? {};
  const formRef = formRefRes?.data ?? formRefRes ?? {};
  const groups = (groupsRes?.data ?? []).map((group) => ({
    _id: new Types.ObjectId(group.id),
    code: group.code,
    name: group.name,
    description: group.description,
    isActive: group.isActive ?? true,
    sortOrder: group.sortOrder ?? 0,
  }));

  const forms = formDetails.map((form) => {
    const resolvedGroupId = form.groupId ?? form.group?.id;
    return {
      _id: new Types.ObjectId(form.id),
      code: form.code,
      name: form.name,
      description: form.description,
      category: form.category,
      groupId: resolvedGroupId ? new Types.ObjectId(resolvedGroupId) : undefined,
      version: form.version,
      status: form.status,
      fields: form.fields ?? [],
      settings: form.settings ?? {},
      ...(form.previousVersionId ? { previousVersionId: new Types.ObjectId(form.previousVersionId) } : {}),
      publishedAt: form.publishedAt ? new Date(form.publishedAt) : undefined,
      archivedAt: form.archivedAt ? new Date(form.archivedAt) : undefined,
      createdAt: form.createdAt ? new Date(form.createdAt) : undefined,
      updatedAt: form.updatedAt ? new Date(form.updatedAt) : undefined,
    };
  });

  const workflows = wfDetails.map((wf) => ({
    _id: new Types.ObjectId(wf.id),
    code: wf.code,
    name: wf.name,
    description: wf.description,
    formDefinitionId: new Types.ObjectId(wf.formDefinitionId),
    formVersion: wf.formVersion ?? wf.formDefinition?.version ?? 1,
    version: wf.version,
    status: wf.status,
    bpmnXml: wf.bpmnXml,
    startStepKey: wf.startStepKey,
    steps: wf.steps ?? [],
    ...(wf.previousVersionId ? { previousVersionId: new Types.ObjectId(wf.previousVersionId) } : {}),
    publishedAt: wf.publishedAt ? new Date(wf.publishedAt) : undefined,
    archivedAt: wf.archivedAt ? new Date(wf.archivedAt) : undefined,
    createdAt: wf.createdAt ? new Date(wf.createdAt) : undefined,
    updatedAt: wf.updatedAt ? new Date(wf.updatedAt) : undefined,
  }));

  const departments = new Map();
  for (const dept of [...(formRef.departments ?? []), ...(wfRef.departments ?? [])]) {
    departments.set(String(dept.id), { _id: dept.id, code: dept.code });
  }

  return {
    groups,
    forms,
    workflows,
    roles: (wfRef.roles ?? []).map((role) => ({ _id: role.id, key: role.key })),
    departments: [...departments.values()],
    positions: (wfRef.positions ?? formRef.positions ?? []).map((pos) => ({ _id: pos.id, code: pos.code })),
    users: (wfRef.users ?? []).map((user) => ({ _id: user.id, email: user.email })),
  };
}

async function loadFromMongo(sourceUri) {
  const sourceConn = await mongoose.createConnection(sourceUri).asPromise();
  try {
    const db = sourceConn.db;
    const [groups, forms, workflows, roles, departments, positions, users] = await Promise.all([
      db.collection('form_groups').find({}).toArray(),
      db.collection('form_definitions').find({}).toArray(),
      db.collection('workflow_definitions').find({}).toArray(),
      db.collection('roles').find({}, { projection: { key: 1 } }).toArray(),
      db.collection('departments').find({}, { projection: { code: 1 } }).toArray(),
      db.collection('positions').find({}, { projection: { code: 1 } }).toArray(),
      db.collection('users').find({}, { projection: { email: 1 } }).toArray(),
    ]);
    return { groups, forms, workflows, roles, departments, positions, users };
  } finally {
    await sourceConn.close();
  }
}

function remapCsvAttribute(xml, attrName, mapId) {
  const pattern = new RegExp(`(${attrName}=["'])([^"']*)(["'])`, 'g');
  return xml.replace(pattern, (_match, prefix, value, suffix) => {
    if (!value.trim()) return `${prefix}${value}${suffix}`;
    const mapped = value
      .split(',')
      .map((item) => mapId(item.trim()))
      .filter(Boolean);
    return `${prefix}${mapped.join(',')}${suffix}`;
  });
}

function normalizeFormSettings(settings, mapDepartmentId) {
  if (!settings) return {};
  const next = withoutRetiredFormSettings(settings);
  if (Array.isArray(settings.allowedDepartmentIds)) {
    next.allowedDepartmentIds = settings.allowedDepartmentIds
      .map((id) => mapDepartmentId(String(id)))
      .filter(Boolean)
      .map((id) => new Types.ObjectId(id));
  }
  return next;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }

  const targetUri = process.env.MONGODB_URI;
  if (!targetUri) {
    throw new Error('MONGODB_URI local chưa được cấu hình trong .env');
  }
  if (!options.sourceUri && !options.apiUrl) {
    printHelp();
    throw new Error('Cần cung cấp SOURCE_MONGODB_URI (--source-uri) hoặc DEPLOY_API_URL (--api-url).');
  }
  if (options.sourceUri && options.sourceUri === targetUri) {
    throw new Error('SOURCE_MONGODB_URI không được trùng với MONGODB_URI local.');
  }

  const sourceData = options.sourceUri
    ? await loadFromMongo(options.sourceUri)
    : await loadFromApi(options);

  await mongoose.connect(targetUri);
  try {
    const db = mongoose.connection.db;
    const now = new Date();

    const [localRoles, localDepts, localPositions, localUsers, localAdmin] = await Promise.all([
      db.collection('roles').find({}, { projection: { key: 1 } }).toArray(),
      db.collection('departments').find({}, { projection: { code: 1 } }).toArray(),
      db.collection('positions').find({}, { projection: { code: 1 } }).toArray(),
      db.collection('users').find({}, { projection: { email: 1 } }).toArray(),
      db.collection('users').findOne({ role: 'ADMIN', isActive: true }, { projection: { _id: 1 } }),
    ]);

    const actorId = localAdmin?._id ?? localUsers[0]?._id ?? new Types.ObjectId();

    const localRoleByKey = new Map(localRoles.map((r) => [String(r.key).toUpperCase(), r._id.toString()]));
    const localDeptByCode = new Map(localDepts.map((d) => [String(d.code).toUpperCase(), d._id.toString()]));
    const localPosByCode = new Map(localPositions.map((p) => [String(p.code).toUpperCase(), p._id.toString()]));
    const localUserByEmail = new Map(localUsers.map((u) => [String(u.email).toLowerCase(), u._id.toString()]));

    const sourceRoleKeyById = new Map(sourceData.roles.map((r) => [String(r._id), String(r.key).toUpperCase()]));
    const sourceDeptCodeById = new Map(sourceData.departments.map((d) => [String(d._id), String(d.code).toUpperCase()]));
    const sourcePosCodeById = new Map(sourceData.positions.map((p) => [String(p._id), String(p.code).toUpperCase()]));
    const sourceUserEmailById = new Map(sourceData.users.map((u) => [String(u._id), String(u.email).toLowerCase()]));

    const mapRoleId = (id) => {
      const key = sourceRoleKeyById.get(id);
      return (key && localRoleByKey.get(key)) || (localRoles.some((r) => r._id.toString() === id) ? id : undefined);
    };
    const mapDeptId = (id) => {
      const code = sourceDeptCodeById.get(id);
      return (code && localDeptByCode.get(code)) || (localDepts.some((d) => d._id.toString() === id) ? id : undefined);
    };
    const mapPosId = (id) => {
      const code = sourcePosCodeById.get(id);
      return (code && localPosByCode.get(code)) || (localPositions.some((p) => p._id.toString() === id) ? id : undefined);
    };
    const mapUserId = (id) => {
      const email = sourceUserEmailById.get(id);
      return (email && localUserByEmail.get(email)) || (localUsers.some((u) => u._id.toString() === id) ? id : undefined);
    };

    const formById = new Map(sourceData.forms.map((form) => [String(form._id), form]));
    const compiler = new BpmnWorkflowCompilerService(new WorkflowGraphValidatorService());

    const preparedGroups = sourceData.groups.map((group) => ({
      _id: group._id instanceof Types.ObjectId ? group._id : new Types.ObjectId(group._id),
      code: group.code,
      name: group.name,
      nameNormalized: group.nameNormalized || String(group.name).trim().toLowerCase(),
      ...(group.description ? { description: group.description } : {}),
      isActive: group.isActive ?? true,
      sortOrder: group.sortOrder ?? 0,
      createdBy: actorId,
      updatedBy: actorId,
      createdAt: group.createdAt ? new Date(group.createdAt) : now,
      updatedAt: group.updatedAt ? new Date(group.updatedAt) : now,
    }));

    const preparedForms = sourceData.forms.map((form) => ({
      _id: form._id instanceof Types.ObjectId ? form._id : new Types.ObjectId(form._id),
      code: form.code,
      version: form.version,
      name: form.name,
      ...(form.description ? { description: form.description } : {}),
      ...(form.category ? { category: form.category } : {}),
      ...(form.groupId ? { groupId: form.groupId instanceof Types.ObjectId ? form.groupId : new Types.ObjectId(form.groupId) } : {}),
      status: form.status,
      fields: form.fields ?? [],
      settings: normalizeFormSettings(form.settings, mapDeptId),
      ...(form.previousVersionId ? { previousVersionId: form.previousVersionId instanceof Types.ObjectId ? form.previousVersionId : new Types.ObjectId(form.previousVersionId) } : {}),
      ...(form.publishedAt ? { publishedAt: new Date(form.publishedAt) } : {}),
      ...(form.archivedAt ? { archivedAt: new Date(form.archivedAt) } : {}),
      createdBy: actorId,
      updatedBy: actorId,
      createdAt: form.createdAt ? new Date(form.createdAt) : now,
      updatedAt: form.updatedAt ? new Date(form.updatedAt) : now,
    }));

    const preparedWorkflows = sourceData.workflows.map((wf) => {
      const linkedForm = formById.get(String(wf.formDefinitionId));
      let xml = String(wf.bpmnXml || '');
      xml = remapCsvAttribute(xml, 'roleIds', mapRoleId);
      xml = remapCsvAttribute(xml, 'positionIds', mapPosId);
      xml = remapCsvAttribute(xml, 'userIds', mapUserId);
      xml = remapCsvAttribute(xml, 'departmentId', mapDeptId);

      const validationMode = wf.status === 'PUBLISHED' ? 'publish' : 'draft';
      const compiled = xml ? compiler.compile(xml, linkedForm?.fields ?? [], { mode: validationMode }) : { valid: false };
      if (xml && (!compiled.valid || !compiled.compiled)) {
        console.warn(`[WARN] ${wf.code} v${wf.version} (${wf.status}) compile notice:`, compiled.errors);
      }

      return {
        _id: wf._id instanceof Types.ObjectId ? wf._id : new Types.ObjectId(wf._id),
        code: wf.code,
        version: wf.version,
        name: wf.name,
        ...(wf.description ? { description: wf.description } : {}),
        formDefinitionId: wf.formDefinitionId instanceof Types.ObjectId ? wf.formDefinitionId : new Types.ObjectId(wf.formDefinitionId),
        formVersion: wf.formVersion,
        status: wf.status,
        bpmnXml: compiled.valid ? removeRetiredBpmnAttributes(xml) : xml,
        startStepKey: compiled.compiled?.startStepKey ?? wf.startStepKey,
        steps: compiled.compiled?.steps ?? withoutRetiredStepMetadata(wf.steps ?? []),
        ...(wf.previousVersionId ? { previousVersionId: wf.previousVersionId instanceof Types.ObjectId ? wf.previousVersionId : new Types.ObjectId(wf.previousVersionId) } : {}),
        ...(wf.publishedAt ? { publishedAt: new Date(wf.publishedAt) } : {}),
        ...(wf.archivedAt ? { archivedAt: new Date(wf.archivedAt) } : {}),
        createdBy: actorId,
        updatedBy: actorId,
        createdAt: wf.createdAt ? new Date(wf.createdAt) : now,
        updatedAt: wf.updatedAt ? new Date(wf.updatedAt) : now,
      };
    });

    console.log(
      `[${options.dryRun ? 'DRY-RUN' : 'CLONE'}] Groups: ${preparedGroups.length}, Forms: ${preparedForms.length}, Workflows: ${preparedWorkflows.length}`,
    );
    for (const form of preparedForms) {
      console.log(`  - Form ${form.code} v${form.version} [${form.status}] (${form.name})`);
    }
    for (const wf of preparedWorkflows) {
      console.log(`  - Workflow ${wf.code} v${wf.version} [${wf.status}] (${wf.name})`);
    }

    if (!options.dryRun) {
      await db.collection('form_groups').deleteMany({});
      if (preparedGroups.length) await db.collection('form_groups').insertMany(preparedGroups);
      await db.collection('form_definitions').deleteMany({});
      if (preparedForms.length) await db.collection('form_definitions').insertMany(preparedForms);
      await db.collection('workflow_definitions').deleteMany({});
      if (preparedWorkflows.length) await db.collection('workflow_definitions').insertMany(preparedWorkflows);
      console.log('Clone completed successfully into local MongoDB!');
    }
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
