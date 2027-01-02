import type { ClientSession, Model, Types } from 'mongoose';
import type { DefinitionStatus, FormDefinition } from '../form-definitions/schemas/form-definition.schema.js';
import type { WorkflowDefinition } from '../workflow-definitions/schemas/workflow-definition.schema.js';

export const definitionBindingLock = 'workflow-definition-bindings';

/** The form version ID is the binding's unique key. Old versions remain available for history. */
interface DefinitionBinding {
  _id: Types.ObjectId;
  workflowDefinitionId: Types.ObjectId;
}

export function definitionBindings(model: Model<FormDefinition> | Model<WorkflowDefinition>) {
  return model.db?.db?.collection<DefinitionBinding>('definition_bindings');
}

export async function effectiveWorkflowId(
  workflows: Model<WorkflowDefinition>, formId: Types.ObjectId, session?: ClientSession,
) {
  const binding = await definitionBindings(workflows)?.findOne({ _id: formId }, { session });
  return binding?.workflowDefinitionId;
}

export async function workflowForForm(
  workflows: Model<WorkflowDefinition>, formId: Types.ObjectId, status: DefinitionStatus, session?: ClientSession,
) {
  const boundId = await effectiveWorkflowId(workflows, formId, session);
  const query = workflows.findOne({ ...(boundId ? { _id: boundId } : { formDefinitionId: formId }), status });
  return session ? query.session(session).exec() : query.exec();
}

export async function effectiveFormIds<T extends { _id: Types.ObjectId; formDefinitionId: Types.ObjectId }>(
  workflows: Model<WorkflowDefinition>, published: readonly T[],
) {
  const collection = definitionBindings(workflows);
  const bindings = collection && published.length
    ? await collection.find({ $or: [
      { workflowDefinitionId: { $in: published.map((item) => item._id) } },
      { _id: { $in: published.map((item) => item.formDefinitionId) } },
    ] }).toArray()
    : [];
  const workflowById = new Map(published.map((item) => [String(item._id), item]));
  const result = new Map(published.map((item) => [String(item.formDefinitionId), item]));
  for (const binding of bindings) {
    const workflow = workflowById.get(String(binding.workflowDefinitionId));
    if (workflow) result.set(String(binding._id), workflow);
    else result.delete(String(binding._id));
  }
  return result;
}

export async function publishedFormForWorkflow(
  forms: Model<FormDefinition>, workflow: { _id: Types.ObjectId; formDefinitionId: Types.ObjectId }, session?: ClientSession,
) {
  const collection = definitionBindings(forms);
  if (!collection) return null;
  const bindings = await collection.find({ $or: [
    { workflowDefinitionId: workflow._id }, { _id: workflow.formDefinitionId },
  ] }, { session }).toArray();
  const formIds = bindings.filter((item) => item.workflowDefinitionId.equals(workflow._id)).map((item) => item._id);
  if (!bindings.some((item) => item._id.equals(workflow.formDefinitionId))) formIds.push(workflow.formDefinitionId);
  const query = forms.findOne({
    _id: { $in: formIds },
    status: 'PUBLISHED',
  });
  if (session) query.session(session);
  return query.exec();
}

export async function publishedFormIds(workflows: Model<WorkflowDefinition>) {
  if (!definitionBindings(workflows)) return workflows.distinct('formDefinitionId', { status: 'PUBLISHED' }).exec();
  const published = await workflows.find({ status: 'PUBLISHED' }).select({ _id: 1, formDefinitionId: 1 }).lean().exec();
  return [...(await effectiveFormIds(workflows, published)).keys()];
}
