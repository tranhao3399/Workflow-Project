/** Display fields available to scoped histories and audit summaries. */
export const definitionAuditMetadataKeys = [
  'version', 'sourceVersion', 'targetVersion', 'sourceName', 'formName', 'workflowName',
  'formVersion', 'workflowVersion', 'previousFormName', 'previousFormVersion',
  'sourceFormName', 'sourceFormVersion', 'targetFormName', 'targetFormVersion', 'publishMode',
  'formVersionBefore', 'formVersionAfter', 'workflowVersionBefore', 'workflowVersionAfter',
] as const;
