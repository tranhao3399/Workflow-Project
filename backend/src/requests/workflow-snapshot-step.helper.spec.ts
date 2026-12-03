import { describe, expect, it } from 'vitest';
import {
  isApprovalStepFlagEnabled,
  resolveRequestDisplayStatus,
} from './workflow-snapshot-step.helper.js';

describe('workflow-snapshot-step.helper', () => {
  const snapshot = {
    steps: [
      {
        stepKey: 'APPROVAL_1',
        name: 'Quản lý trực tiếp duyệt',
        type: 'APPROVAL',
        approvalMode: 'ANY',
        statusLabel: 'Chờ Quản lý trực tiếp duyệt',
        allowRevision: false,
      },
      {
        stepKey: 'APPROVAL_2',
        name: 'Ban Giám đốc duyệt',
        type: 'APPROVAL',
        approvalMode: 'ALL',
      },
    ],
  };

  it('given any request status or step metadata, when resolving displayStatusLabel, then returns undefined so standardized system status labels apply', () => {
    expect(resolveRequestDisplayStatus({
      status: 'IN_PROGRESS',
      currentStepKey: 'APPROVAL_1',
      workflowSnapshot: snapshot,
    })).toBeUndefined();
    expect(resolveRequestDisplayStatus(
      {
        status: 'IN_PROGRESS',
        currentStepKey: 'APPROVAL_2',
        workflowSnapshot: snapshot,
      },
      { approvedCount: 1, totalCount: 3 },
    )).toBeUndefined();
    expect(resolveRequestDisplayStatus({
      status: 'REVISION_REQUESTED',
      currentStepKey: 'APPROVAL_1',
      workflowSnapshot: snapshot,
    })).toBeUndefined();
    expect(resolveRequestDisplayStatus({
      status: 'APPROVED',
      currentStepKey: 'APPROVAL_2',
      workflowSnapshot: snapshot,
    })).toBeUndefined();
  });

  it('given allowRevision=false vs unset, when checked, then enforces explicit false and defaults to true', () => {
    expect(isApprovalStepFlagEnabled(snapshot, 'APPROVAL_1', 'allowRevision', true)).toBe(false);
    expect(isApprovalStepFlagEnabled(snapshot, 'APPROVAL_2', 'allowRevision', true)).toBe(true);
  });
});
