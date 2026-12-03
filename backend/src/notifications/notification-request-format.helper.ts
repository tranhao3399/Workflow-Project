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
