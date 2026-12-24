/**
 * Formats a concise request reference with its full request code for in-app notifications
 * (e.g. `Đề xuất mua sắm thiết bị (DE_XUAT_MUA_SAM-000004)` or fallback `Phiếu DE_XUAT_MUA_SAM-000004`).
 */
export function formatRequestNotificationSummary(
  title: string | undefined,
  requestNo: string | undefined,
): string {
  const fullCode = requestNo?.trim() ?? '';
  const trimmedTitle = title?.trim();
  if (trimmedTitle && fullCode) return `${trimmedTitle} (${fullCode})`;
  if (trimmedTitle) return trimmedTitle;
  return fullCode ? `Phiếu ${fullCode}` : 'Phiếu yêu cầu';
}

export const RESUBMITTED_APPROVAL_ACTION = 'RESUBMITTED_FOR_APPROVAL';

export function isResubmittedApprovalAction(action: unknown): boolean {
  return typeof action === 'string' && action.toUpperCase() === RESUBMITTED_APPROVAL_ACTION;
}

/** Automatic in-app copy must never prevent a valid workflow transition. */
export function boundAutomaticNotificationText(value: string, limit: number): string {
  const text = value.trim();
  if (text.length <= limit) return text;
  let end = Math.max(0, limit - 1);
  // Do not split an emoji's UTF-16 surrogate pair at the truncation boundary.
  if (end > 0 && /[\uD800-\uDBFF]/.test(text[end - 1])) end -= 1;
  return `${text.slice(0, end).trimEnd()}…`;
}
