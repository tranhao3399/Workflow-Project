import { WORKFLOW_BPMN_EXTENSION_NAMESPACE } from './schemas/workflow-definition.schema.js';
import type { WorkflowStep } from './schemas/workflow-definition.schema.js';

const approvalAttributes = new Set(['includeInactive', 'allowSelfApproval', 'statusLabel']);
const actionAttributes = new Set(['includeInactive', 'allowNegative']);

/** Strip retired attributes from validated authoring XML, preserving the rest byte for byte. */
export function removeRetiredBpmnAttributes(xml: string): string {
  // Consume whole quoted attributes, comments, CDATA and processing instructions as single tokens.
  const tags = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<([\w:.-]+)((?:"[^"]*"|'[^']*'|[^"'<>])*)>/g;
  const attributes = /(\s+)([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  const workflowPrefixes = new Set<string>();
  return xml.replace(tags, (tag: string, name?: string, content?: string) => {
    if (!name || content === undefined) return tag;
    const [prefix, local] = name.split(':');
    if (name === 'definitions' || local === 'definitions') {
      for (const [, , key, double, single] of content.matchAll(attributes)) {
        if (key.startsWith('xmlns:') && (double ?? single) === WORKFLOW_BPMN_EXTENSION_NAMESPACE) {
          workflowPrefixes.add(key.slice(6));
        }
      }
      return tag;
    }
    if (!workflowPrefixes.has(prefix)) return tag;
    const retired = local === 'approval' ? approvalAttributes : local === 'action' ? actionAttributes : undefined;
    if (!retired) return tag;
    return '<' + name + content.replace(attributes, (attribute, _space, key) => retired.has(key) ? '' : attribute) + '>';
  });
}

/** Compare compiled definitions without treating retained metadata as a graph change. */
export function withoutRetiredStepMetadata(steps: readonly WorkflowStep[]): WorkflowStep[];
export function withoutRetiredStepMetadata(steps: readonly unknown[]): unknown[];
export function withoutRetiredStepMetadata(steps: readonly unknown[]): unknown[] {
  const cleanRule = (rule: unknown) => rule && typeof rule === 'object'
    ? Object.fromEntries(Object.entries(rule).filter(([key]) => key !== 'includeInactive')) : rule;
  return steps.map((step) => {
    if (!step || typeof step !== 'object') return step;
    const document = step as { toObject?: () => object };
    const clean = Object.fromEntries(Object.entries(document.toObject?.() ?? step).filter(([key]) => key !== 'allowSelfApproval' && key !== 'statusLabel'));
    if ('assigneeRule' in clean) clean.assigneeRule = cleanRule(clean.assigneeRule);
    if (clean.actionConfig && typeof clean.actionConfig === 'object') {
      const action = Object.fromEntries(Object.entries(clean.actionConfig).filter(([key]) => key !== 'allowNegative'));
      if ('assigneeRule' in action) action.assigneeRule = cleanRule(action.assigneeRule);
      clean.actionConfig = action;
    }
    return clean;
  });
}
