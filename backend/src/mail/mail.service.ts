import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer, { type Transporter } from 'nodemailer';
import type { NotificationType } from '../notifications/schemas/notification.schema.js';
import { isResubmittedApprovalAction } from '../notifications/notification-request-format.helper.js';
import { SettingsService } from '../settings/settings.service.js';

export interface RequestNotificationEmailPayload {
  toEmail: string;
  recipientName?: string;
  type: NotificationType;
  title: string;
  message: string;
  requestNo?: string;
  requestTitle?: string;
  formName?: string;
  requesterName?: string;
  requesterDepartment?: string;
  stepName?: string;
  statusLabel?: string;
  notificationAction?: string;
  decisionResult?: 'APPROVED' | 'REJECTED' | 'REVISION_REQUESTED';
  decisionComment?: string;
  actorName?: string;
  submittedAt?: Date | string;
  assignedAt?: Date | string;
  resubmittedAt?: Date | string;
  dueAt?: Date | string;
  actionUrl?: string;
}

const MAX_EMAIL_SUBJECT_TOPIC_LENGTH = 42;

const notificationAccentStyles: Record<
  Exclude<NotificationType, 'COMMENT'>,
  { subjectTag: string; color: string }
> = {
  APPROVAL: { subjectTag: 'Cần phê duyệt', color: '#1d4ed8' },
  REVISION: { subjectTag: 'Yêu cầu bổ sung', color: '#b45309' },
  DECISION: { subjectTag: 'Kết quả xử lý', color: '#15803d' },
  SLA: { subjectTag: 'Quá hạn duyệt', color: '#b91c1c' },
  WORKFLOW: { subjectTag: 'Thông báo', color: '#0f766e' },
  SYSTEM: { subjectTag: 'Thông báo phiếu', color: '#334155' },
};

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private transporter?: Transporter;
  private transporterKey?: string;

  constructor(
    private readonly configService: ConfigService,
    @Optional() private readonly settingsService?: SettingsService,
  ) {}

  invalidateTransporter(): void {
    this.transporter = undefined;
    this.transporterKey = undefined;
  }

  private brandTitle(): string {
    const general = this.settingsService?.getCached().general;
    if (!general) return 'NexaSport Workflow';
    return `${general.companyName} ${general.systemName}`.trim() || 'NexaSport Workflow';
  }

  isRequestNotificationEmailEnabled(type: NotificationType): boolean {
    if (type === 'COMMENT') return false;
    const emailSettings = this.settingsService?.getCached().email;
    if (!emailSettings) return true;
    if (!emailSettings.enabled) return false;
    switch (type) {
      case 'APPROVAL':
        return emailSettings.events.approvalAssigned;
      case 'REVISION':
        return emailSettings.events.revisionRequested;
      case 'DECISION':
        return emailSettings.events.decisionCompleted;
      case 'SLA':
        return emailSettings.events.slaOverdue;
      case 'WORKFLOW':
      case 'SYSTEM':
      default:
        return true;
    }
  }

  async sendPasswordResetOtp(email: string, otp: string): Promise<boolean> {
    const brand = this.brandTitle();
    return this.dispatchMail(
      {
        to: email,
        subject: `Mã đặt lại mật khẩu - ${brand}`,
        text: `Mã xác minh đặt lại mật khẩu của bạn là: ${otp}. Mã có hiệu lực trong 10 phút. Nếu bạn không yêu cầu đặt lại mật khẩu, vui lòng bỏ qua email này.`,
        html: `<p>Mã xác minh đặt lại mật khẩu của bạn là:</p><p style="font-size:24px;font-weight:700;letter-spacing:4px">${otp}</p><p>Mã có hiệu lực trong <strong>10 phút</strong>.</p><p>Nếu bạn không yêu cầu đặt lại mật khẩu, vui lòng bỏ qua email này.</p>`,
      },
      'đặt lại mật khẩu',
    );
  }

  async sendTestEmail(
    toEmail: string,
    actorName?: string,
  ): Promise<{ sent: boolean; message: string }> {
    const brand = this.brandTitle();
    const sentAt = new Intl.DateTimeFormat('vi-VN', {
      dateStyle: 'short',
      timeStyle: 'medium',
    }).format(new Date());
    const message = {
      to: toEmail,
      subject: `[${brand}] Email kiểm tra cấu hình gửi thư`,
      text: `Xin chào${actorName ? ` ${actorName}` : ''},\n\nĐây là email kiểm tra kết nối gửi thư từ hệ thống ${brand} lúc ${sentAt}.\nKết nối máy chủ gửi thư đang hoạt động bình thường.`,
      html: `
<div style="margin:0;padding:24px 16px;background-color:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
  <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:560px;margin:0 auto;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;">
    <tr>
      <td style="padding:18px 24px;background-color:#0f172a;color:#ffffff;">
        <div style="font-size:12px;letter-spacing:0.06em;text-transform:uppercase;color:#94a3b8;font-weight:700;">${escapeHtml(brand)}</div>
        <div style="margin-top:4px;font-size:17px;font-weight:700;">Kiểm tra kết nối gửi Email</div>
      </td>
    </tr>
    <tr>
      <td style="padding:22px 24px;font-size:14px;line-height:1.6;color:#334155;">
        <p style="margin:0 0 12px;">Xin chào${actorName ? ` <strong>${escapeHtml(actorName)}</strong>` : ''},</p>
        <p style="margin:0 0 14px;">Email này xác nhận cấu hình gửi thư trên hệ thống <strong>${escapeHtml(brand)}</strong> đã kết nối và gửi thư thành công.</p>
        <p style="margin:0;color:#64748b;font-size:12.5px;">Thời gian kiểm tra: ${escapeHtml(sentAt)}</p>
      </td>
    </tr>
  </table>
</div>`.trim(),
    };

    const webhookUrl = this.resolveWebhookUrl();
    if (webhookUrl) {
      try {
        await this.sendViaWebhook(webhookUrl, message);
        return {
          sent: true,
          message: `Đã gửi email kiểm tra thành công tới ${toEmail} qua Mail Webhook.`,
        };
      } catch (error) {
        const detail = error instanceof Error ? error.message : 'Kết nối Mail Webhook thất bại.';
        return {
          sent: false,
          message: `Không thể gửi email qua Mail Webhook: ${detail}`,
        };
      }
    }

    const brevoApiKey = this.resolveBrevoApiKey();
    if (brevoApiKey) {
      const sender = this.resolveBrevoSender();
      if (!sender) {
        return {
          sent: false,
          message: 'Chưa cấu hình email người gửi (MAIL_FROM hoặc Email gửi) cho Brevo.',
        };
      }
      try {
        await this.sendViaBrevo(brevoApiKey, sender, message);
        return {
          sent: true,
          message: `Đã gửi email kiểm tra thành công tới ${toEmail} qua Brevo.`,
        };
      } catch (error) {
        const detail = error instanceof Error ? error.message : 'Kết nối Brevo API thất bại.';
        return {
          sent: false,
          message: `Không thể gửi email qua Brevo: ${detail}`,
        };
      }
    }

    const transporter = this.getTransporter();
    const from = this.resolveFromAddress();
    if (!transporter || !from) {
      return {
        sent: false,
        message: 'Chưa cấu hình đầy đủ thông tin máy chủ SMTP (Host, Tài khoản, Mật khẩu, Email gửi).',
      };
    }

    try {
      await transporter.sendMail({ from, ...message });
      return {
        sent: true,
        message: `Đã gửi email kiểm tra thành công tới ${toEmail}.`,
      };
    } catch (error) {
      const smtpError = error as { code?: string; responseCode?: number; message?: string };
      if (smtpError.code === 'EAUTH' || smtpError.responseCode === 535) {
        return {
          sent: false,
          message: 'Máy chủ SMTP từ chối xác thực. Vui lòng kiểm tra lại tài khoản và mật khẩu ứng dụng (App Password).',
        };
      }
      return {
        sent: false,
        message: 'Không thể kết nối tới máy chủ SMTP. Vui lòng kiểm tra lại Host, Port và thông tin tài khoản.',
      };
    }
  }

  async sendRequestNotification(payload: RequestNotificationEmailPayload): Promise<boolean> {
    if (!this.isRequestNotificationEmailEnabled(payload.type)) {
      return false;
    }
    const brand = this.brandTitle();
    const supportEmail = this.settingsService?.getCached().general.supportEmail?.trim();
    const timeZone = this.settingsService?.getCached().general.timezone || 'Asia/Ho_Chi_Minh';
    const accent = this.resolveAccentStyle(payload);
    const subject = this.buildRequestEmailSubject(payload, accent.subjectTag);
    const intro = this.buildRequestEmailIntro(payload);
    const actionLabel =
      payload.type === 'APPROVAL' || payload.type === 'SLA' || isResubmittedApprovalAction(payload.notificationAction)
        ? 'Xem và phê duyệt'
        : 'Xem chi tiết phiếu';
    const safeUrl = sanitizeActionUrl(payload.actionUrl);
    const greeting = payload.recipientName
      ? `Xin chào ${payload.recipientName},`
      : 'Xin chào,';

    const isApproverEmail = payload.type === 'APPROVAL' || payload.type === 'SLA' || isResubmittedApprovalAction(payload.notificationAction);
    const isResubmitted = this.isResubmittedEmail(payload);
    const stepReceivedSource = isResubmitted
      ? (payload.resubmittedAt ?? payload.assignedAt ?? payload.submittedAt)
      : isApproverEmail
        ? (payload.assignedAt ?? payload.submittedAt)
        : payload.submittedAt;
    const stepReceivedLabel = isResubmitted
      ? 'Thời gian gửi lại'
      : isApproverEmail && payload.assignedAt
        ? 'Thời gian nhận bước'
        : 'Thời gian gửi';
    const stepReceivedText = formatEmailDateTime(stepReceivedSource, timeZone);

    const dueDate = parseEmailDate(payload.dueAt);
    const dueAtFormatted = dueDate ? formatEmailDateTime(dueDate, timeZone) : undefined;
    const isDueOverdue = Boolean(
      dueAtFormatted && (payload.type === 'SLA' || (dueDate && dueDate.getTime() <= Date.now())),
    );
    const dueAtText = dueAtFormatted
      ? isDueOverdue
        ? `${dueAtFormatted} · Đã quá hạn`
        : dueAtFormatted
      : undefined;

    const includeStatusRow = !isApproverEmail;
    const requesterSummary = payload.requesterName
      ? payload.requesterDepartment
        ? `${payload.requesterName} (${payload.requesterDepartment})`
        : payload.requesterName
      : undefined;

    const normalizedFormName = payload.formName?.trim();
    const normalizedRequestTitle = payload.requestTitle?.trim();
    const hideDuplicateTitle = Boolean(
      normalizedFormName
      && normalizedRequestTitle
      && normalizedFormName.toLocaleLowerCase('vi') === normalizedRequestTitle.toLocaleLowerCase('vi'),
    );

    const rawRows: Array<{
      label: string;
      value?: string;
      isCode?: boolean;
      isBreakWord?: boolean;
      isOverdue?: boolean;
    }> = [
      { label: 'Mã phiếu', value: payload.requestNo, isCode: true },
      { label: 'Biểu mẫu', value: normalizedFormName },
      ...(!hideDuplicateTitle
        ? [{ label: 'Tiêu đề phiếu', value: normalizedRequestTitle, isBreakWord: true }]
        : []),
      { label: 'Người gửi', value: requesterSummary },
      { label: 'Bước xử lý', value: payload.stepName },
      { label: stepReceivedLabel, value: stepReceivedText },
      { label: 'Hạn phê duyệt', value: dueAtText, isOverdue: isDueOverdue },
      ...(includeStatusRow ? [{ label: 'Trạng thái', value: payload.statusLabel }] : []),
    ];
    const detailRows = rawRows.filter(
      (entry): entry is { label: string; value: string; isCode?: boolean; isBreakWord?: boolean; isOverdue?: boolean } =>
        Boolean(entry.value?.trim()),
    );

    const noteBlock = this.resolveDecisionNoteBlock(payload);
    const actorName = payload.actorName?.trim();
    const actorLabel = this.requestActorLabel(payload);
    const textLines = [
      greeting,
      '',
      payload.title,
      intro.text,
      ...(detailRows.length > 0 ? ['', ...detailRows.map((row) => `- ${row.label}: ${row.value}`)] : []),
      ...(noteBlock
        ? [
            '',
            `${noteBlock.label}: ${noteBlock.text}`,
          ]
        : []),
      ...(actorName ? ['', `${actorLabel}: ${actorName}`] : []),
      ...(safeUrl ? ['', `${actionLabel}: ${safeUrl}`] : []),
      '',
      `Email được gửi tự động từ hệ thống ${brand}.${supportEmail ? ` Hỗ trợ kỹ thuật: ${supportEmail}.` : ''}`,
    ];

    const detailRowsHtml = detailRows
      .map((row) => {
        const valueStyleParts = [
          'padding:8px 12px',
          'border-bottom:1px solid #e2e8f0',
          `color:${row.isOverdue ? '#b91c1c' : row.isCode ? '#1d4ed8' : '#0f172a'}`,
          'font-size:13px',
          `font-weight:${row.isOverdue ? '700' : '600'}`,
          'vertical-align:top',
          ...(row.isBreakWord
            ? ['word-break:break-word', 'overflow-wrap:anywhere']
            : ['word-break:break-word']),
        ];
        return `<tr><td style="padding:8px 12px;border-bottom:1px solid #e2e8f0;color:#64748b;font-size:13px;width:140px;vertical-align:top;">${escapeHtml(row.label)}</td><td style="${valueStyleParts.join(';')};">${escapeHtml(row.value)}</td></tr>`;
      })
      .join('');

    const actorHtml = actorName
      ? `<div style="margin-top:6px;font-size:11.5px;line-height:1.5;font-weight:400;color:#64748b;word-break:break-word;overflow-wrap:anywhere;">${escapeHtml(actorLabel)}: ${escapeHtml(actorName)}</div>`
      : '';
    const noteBlockHtml = noteBlock
      ? `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse;border:1px solid #e2e8f0;border-left:4px solid ${noteBlock.borderColor};border-radius:6px;background-color:${noteBlock.bgColor};margin-bottom:20px;"><tr><td style="padding:12px 14px;"><div style="font-size:12px;font-weight:600;color:${noteBlock.labelColor};margin-bottom:6px;">${escapeHtml(noteBlock.label)}</div><div style="font-size:13.5px;line-height:1.55;color:#0f172a;word-break:break-word;overflow-wrap:anywhere;">${formatMultilineHtml(noteBlock.text)}</div>${actorHtml}</td></tr></table>`
      : actorHtml ? `<div style="margin-bottom:20px;">${actorHtml}</div>` : '';

    const html = `
<div style="margin:0;padding:24px 16px;background-color:#f1f5f9;font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
  <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width:600px;margin:0 auto;background-color:#ffffff;border:1px solid #e2e8f0;border-radius:8px;overflow:hidden;">
    <tr>
      <td style="padding:18px 24px;background-color:#0f172a;color:#ffffff;">
        <div style="font-size:12px;letter-spacing:0.06em;text-transform:uppercase;color:#94a3b8;font-weight:700;">${escapeHtml(brand)}</div>
        <div style="margin-top:4px;font-size:17px;font-weight:700;line-height:1.35;">${escapeHtml(payload.title)}</div>
      </td>
    </tr>
    <tr>
      <td style="padding:22px 24px;">
        <p style="margin:0 0 8px;font-size:14px;color:#334155;">${escapeHtml(greeting)}</p>
        <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#0f172a;">${intro.html}</p>
        ${detailRowsHtml ? `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="table-layout:fixed;border-collapse:collapse;border:1px solid #e2e8f0;border-radius:6px;background-color:#f8fafc;margin-bottom:20px;">${detailRowsHtml}</table>` : ''}
        ${noteBlockHtml}
        ${safeUrl ? `<p style="margin:0 0 8px;"><a href="${escapeHtml(safeUrl)}" style="display:inline-block;padding:10px 18px;border-radius:6px;background-color:#1d4ed8;color:#ffffff;text-decoration:none;font-size:14px;font-weight:700;">${escapeHtml(actionLabel)}</a></p>` : ''}
      </td>
    </tr>
    <tr>
      <td style="padding:14px 24px;border-top:1px solid #e2e8f0;background-color:#f8fafc;color:#64748b;font-size:12px;">
        Đây là email thông báo tự động từ hệ thống ${escapeHtml(brand)}. Vui lòng không trả lời trực tiếp email này.${supportEmail ? ` Cần hỗ trợ, vui lòng liên hệ <a href="mailto:${escapeHtml(supportEmail)}" style="color:#1d4ed8;text-decoration:none;">${escapeHtml(supportEmail)}</a>.` : ''}
      </td>
    </tr>
  </table>
</div>`.trim();

    return this.dispatchMail(
      {
        to: payload.toEmail,
        subject,
        text: textLines.join('\n'),
        html,
      },
      `thông báo phiếu ${payload.requestNo ?? ''}`.trim(),
    );
  }

  private isResubmittedEmail(payload: RequestNotificationEmailPayload): boolean {
    if (isResubmittedApprovalAction(payload.notificationAction)) return true;
    if (payload.type !== 'REVISION') return false;
    return (
      payload.notificationAction?.toUpperCase() === 'RESUBMITTED'
      || (!payload.decisionResult && payload.title.includes('đã được gửi lại'))
    );
  }

  private isReassignedApprovalEmail(payload: RequestNotificationEmailPayload): boolean {
    if (payload.type !== 'APPROVAL') return false;
    return (
      payload.notificationAction?.toUpperCase() === 'REASSIGNED'
      || payload.title.includes('chuyển giao')
      || payload.message.includes('được chuyển cho bạn')
    );
  }

  private resolveAccentStyle(payload: RequestNotificationEmailPayload): { subjectTag: string; color: string } {
    if (isResubmittedApprovalAction(payload.notificationAction)) {
      return { subjectTag: 'Phiếu đã được bổ sung và gửi lại', color: '#1d4ed8' };
    }
    if (this.isReassignedApprovalEmail(payload)) {
      return { subjectTag: 'Chuyển giao phê duyệt', color: '#1d4ed8' };
    }
    if (this.isResubmittedEmail(payload)) {
      return { subjectTag: 'Đã gửi lại', color: '#1d4ed8' };
    }
    if (
      payload.type === 'DECISION'
      && (payload.decisionResult === 'REJECTED' || payload.statusLabel === 'Đã từ chối')
    ) {
      return { subjectTag: 'Đã từ chối', color: '#b91c1c' };
    }
    if (
      payload.type === 'DECISION'
      && (payload.decisionResult === 'APPROVED' || payload.statusLabel === 'Đã phê duyệt')
    ) {
      return { subjectTag: 'Đã phê duyệt', color: '#15803d' };
    }
    return payload.type === 'COMMENT' ? notificationAccentStyles.SYSTEM : notificationAccentStyles[payload.type];
  }

  private requestActorLabel(payload: RequestNotificationEmailPayload): string {
    if (this.isReassignedApprovalEmail(payload)) return 'Người chuyển giao';
    if (payload.type === 'REVISION') return this.isResubmittedEmail(payload) ? 'Người gửi lại' : 'Người yêu cầu bổ sung';
    if (payload.type === 'DECISION') {
      if (payload.decisionResult === 'REJECTED' || payload.statusLabel === 'Đã từ chối') return 'Người từ chối';
      if (payload.decisionResult === 'APPROVED' || payload.statusLabel === 'Đã phê duyệt') return 'Người phê duyệt';
    }
    return 'Người thực hiện';
  }

  private resolveDecisionNoteBlock(
    payload: RequestNotificationEmailPayload,
  ):
    | {
        label: string;
        text: string;
        borderColor: string;
        bgColor: string;
        labelColor: string;
      }
    | undefined {
    const text = payload.decisionComment?.trim();
    if (!text) return undefined;
    if (this.isReassignedApprovalEmail(payload)) {
      return { label: 'Lý do chuyển giao', text, borderColor: '#1d4ed8', bgColor: '#eff6ff', labelColor: '#1e40af' };
    }
    if (payload.type === 'REVISION') {
      return {
        label: this.isResubmittedEmail(payload) ? 'Nội dung bổ sung' : 'Nội dung cần bổ sung',
        text,
        borderColor: '#b45309',
        bgColor: '#fffbeb',
        labelColor: '#92400e',
      };
    }
    if (
      payload.type === 'DECISION'
      && (payload.decisionResult === 'REJECTED' || payload.statusLabel === 'Đã từ chối')
    ) {
      return {
        label: 'Lý do từ chối',
        text,
        borderColor: '#b91c1c',
        bgColor: '#fef2f2',
        labelColor: '#991b1b',
      };
    }
    if (
      payload.type === 'DECISION'
      && (payload.decisionResult === 'APPROVED' || payload.statusLabel === 'Đã phê duyệt')
    ) {
      return {
        label: 'Ghi chú',
        text,
        borderColor: '#15803d',
        bgColor: '#f0fdf4',
        labelColor: '#166534',
      };
    }
    return {
      label: 'Ghi chú',
      text,
      borderColor: '#334155',
      bgColor: '#f8fafc',
      labelColor: '#334155',
    };
  }

  private buildRequestEmailSubject(
    payload: RequestNotificationEmailPayload,
    subjectTag: string,
  ): string {
    const rawFormName = payload.formName?.trim();
    const rawRequestTitle = payload.requestTitle?.trim();
    const rawNotificationTitle = payload.title.trim();
    const isCustomWorkflowTitle =
      payload.type === 'WORKFLOW'
      && rawNotificationTitle.length > 0
      && rawNotificationTitle !== 'Thông báo theo dõi phiếu';
    const topicSource = isCustomWorkflowTitle
      ? rawNotificationTitle
      : rawFormName || rawRequestTitle || rawNotificationTitle;
    const topic = truncateEmailTopic(topicSource, MAX_EMAIL_SUBJECT_TOPIC_LENGTH);
    const requestNo = payload.requestNo?.trim();
    return requestNo
      ? `[${subjectTag}] ${requestNo} - ${topic}`
      : `[${subjectTag}] ${topic}`;
  }

  private buildRequestEmailIntro(payload: RequestNotificationEmailPayload): { text: string; html: string } {
    const requester = payload.requesterName?.trim();
    const step = payload.stepName?.trim();
    const boldText = (value: string) => `<strong>${escapeHtml(value)}</strong>`;
    if (isResubmittedApprovalAction(payload.notificationAction)) {
      const sender = requester || 'Người tạo phiếu';
      return {
        text: `${sender} đã bổ sung và gửi lại phiếu yêu cầu, đang chờ bạn phê duyệt${step ? ` tại bước ${step}` : ''}.`,
        html: `${boldText(sender)} đã bổ sung và gửi lại phiếu yêu cầu, đang chờ bạn phê duyệt${step ? ` tại bước ${boldText(step)}` : ''}.`,
      };
    }
    if (payload.type === 'APPROVAL') {
      if (this.isReassignedApprovalEmail(payload)) {
        return {
          text: `${requester ? `Phiếu yêu cầu từ ${requester}` : 'Một phiếu yêu cầu'} vừa được chuyển giao cho bạn xử lý${step ? ` tại bước ${step}` : ''}.`,
          html: `${requester ? `Phiếu yêu cầu từ ${boldText(requester)}` : 'Một phiếu yêu cầu'} vừa được chuyển giao cho bạn xử lý${step ? ` tại bước ${boldText(step)}` : ''}.`,
        };
      }
      return {
        text: `${requester ? `${requester} vừa gửi một phiếu yêu cầu mới` : 'Hệ thống vừa tiếp nhận một phiếu yêu cầu mới'} và đang chờ bạn xử lý${step ? ` tại bước ${step}` : ''}.`,
        html: `${requester ? `${boldText(requester)} vừa gửi một phiếu yêu cầu mới` : 'Hệ thống vừa tiếp nhận một phiếu yêu cầu mới'} và đang chờ bạn xử lý${step ? ` tại bước ${boldText(step)}` : ''}.`,
      };
    }
    if (payload.type === 'SLA') {
      return {
        text: `${requester ? `Phiếu yêu cầu của ${requester}` : 'Phiếu yêu cầu'}${step ? ` tại bước ${step}` : ''} đã quá hạn xử lý. Vui lòng kiểm tra và xử lý sớm.`,
        html: `${requester ? `Phiếu yêu cầu của ${boldText(requester)}` : 'Phiếu yêu cầu'}${step ? ` tại bước ${boldText(step)}` : ''} đã quá hạn xử lý. Vui lòng kiểm tra và xử lý sớm.`,
      };
    }
    if (payload.type === 'REVISION') {
      if (this.isResubmittedEmail(payload)) {
        const sender = requester || 'Người tạo phiếu';
        return {
          text: `${sender} đã bổ sung thông tin và gửi lại phiếu yêu cầu${step ? `. Phiếu đang ở bước ${step}` : ''}.`,
          html: `${boldText(sender)} đã bổ sung thông tin và gửi lại phiếu yêu cầu${step ? `. Phiếu đang ở bước ${boldText(step)}` : ''}.`,
        };
      }
      return {
        text: `Phiếu yêu cầu của bạn cần bổ sung thông tin${step ? ` tại bước ${step}` : ''}.`,
        html: `Phiếu yêu cầu của bạn cần bổ sung thông tin${step ? ` tại bước ${boldText(step)}` : ''}.`,
      };
    }
    if (payload.type === 'DECISION') {
      return {
        text: `Phiếu yêu cầu của bạn đã có kết quả xử lý cuối cùng${payload.statusLabel ? `: ${payload.statusLabel}` : ''}.`,
        html: `Phiếu yêu cầu của bạn đã có kết quả xử lý cuối cùng${payload.statusLabel ? `: ${boldText(payload.statusLabel)}` : ''}.`,
      };
    }
    return {
      text: payload.message,
      html: escapeHtml(payload.message),
    };
  }

  private resolveFromAddress(): string | undefined {
    const emailSettings = this.settingsService?.getCached().email;
    const rawFrom = emailSettings?.fromEmail?.trim() || this.configService.get<string>('MAIL_FROM')?.trim();
    if (!rawFrom) return undefined;
    if (rawFrom.includes('<') || !emailSettings?.fromName?.trim()) {
      return rawFrom;
    }
    return `"${emailSettings.fromName.trim().replaceAll('"', '')}" <${rawFrom}>`;
  }

  private resolveWebhookUrl(): string | undefined {
    const raw = this.configService.get<string>('MAIL_WEBHOOK_URL')?.trim();
    if (!raw) return undefined;
    return /^https?:\/\//i.test(raw) ? raw : undefined;
  }

  private resolveBrevoApiKey(): string | undefined {
    return this.configService.get<string>('BREVO_API_KEY')?.trim() || undefined;
  }

  private resolveBrevoSender(): { email: string; name?: string } | undefined {
    const emailSettings = this.settingsService?.getCached().email;
    const rawFrom =
      this.resolveFromAddress() ||
      emailSettings?.smtpUser?.trim() ||
      this.configService.get<string>('MAIL_USER')?.trim();
    if (!rawFrom) return undefined;
    return parseBrevoSender(rawFrom, emailSettings?.fromName?.trim() || this.brandTitle());
  }

  private async dispatchMail(
    message: { to: string; subject: string; text: string; html: string },
    contextLabel: string,
  ): Promise<boolean> {
    const webhookUrl = this.resolveWebhookUrl();
    if (webhookUrl) {
      try {
        await this.sendViaWebhook(webhookUrl, message);
        return true;
      } catch (error) {
        const detail = error instanceof Error ? error.message : 'Kết nối Mail Webhook thất bại.';
        this.logger.error(`Không thể gửi email ${contextLabel} qua Mail Webhook: ${detail}`);
        return false;
      }
    }

    const brevoApiKey = this.resolveBrevoApiKey();
    if (brevoApiKey) {
      const sender = this.resolveBrevoSender();
      if (!sender) {
        this.logger.warn(`Email ${contextLabel} was not sent because sender email is not configured for Brevo.`);
        return false;
      }
      try {
        await this.sendViaBrevo(brevoApiKey, sender, message);
        return true;
      } catch (error) {
        const detail = error instanceof Error ? error.message : 'Kết nối Brevo API thất bại.';
        this.logger.error(`Không thể gửi email ${contextLabel} qua Brevo: ${detail}`);
        return false;
      }
    }

    const transporter = this.getTransporter();
    const from = this.resolveFromAddress();
    if (!transporter || !from) {
      this.logger.warn(`Email ${contextLabel} was not sent because SMTP is not configured.`);
      return false;
    }

    try {
      await transporter.sendMail({ from, ...message });
      return true;
    } catch (error) {
      const smtpError = error as { code?: string; responseCode?: number };
      if (smtpError.code === 'EAUTH' || smtpError.responseCode === 535) {
        this.logger.error(`Không thể gửi email ${contextLabel}: Gmail từ chối thông tin xác thực SMTP. Hãy tạo App Password mới và cập nhật MAIL_PASSWORD.`);
      } else {
        this.logger.error(`Không thể gửi email ${contextLabel} do kết nối SMTP thất bại.`);
      }
      return false;
    }
  }

  private async sendViaWebhook(
    webhookUrl: string,
    message: { to: string; subject: string; text: string; html: string },
  ): Promise<void> {
    const emailSettings = this.settingsService?.getCached().email;
    const fromName = emailSettings?.fromName?.trim() || this.brandTitle();
    const secret = this.configService.get<string>('MAIL_WEBHOOK_SECRET')?.trim() || undefined;
    const response = await fetch(webhookUrl, {
      method: 'POST',
      signal: AbortSignal.timeout(12_000),
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
      },
      redirect: 'follow',
      body: JSON.stringify({
        ...(secret ? { secret } : {}),
        to: message.to,
        subject: message.subject,
        text: message.text,
        html: message.html,
        fromName,
      }),
    });

    const raw = (await response.text().catch(() => '')).trim();
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}${raw ? ` - ${raw.slice(0, 200)}` : ''}`);
    }
    if (raw) {
      let parsed: { ok?: boolean; error?: string } | undefined;
      try {
        parsed = JSON.parse(raw) as { ok?: boolean; error?: string };
      } catch {
        throw new Error('Phản hồi từ Mail Webhook không phải JSON hợp lệ (kiểm tra quyền truy cập Anyone trên Apps Script).');
      }
      if (parsed.ok === false) {
        throw new Error(parsed.error || 'Mail Webhook từ chối yêu cầu.');
      }
    }
  }

  private async sendViaBrevo(
    apiKey: string,
    sender: { email: string; name?: string },
    message: { to: string; subject: string; text: string; html: string },
  ): Promise<void> {
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      signal: AbortSignal.timeout(12_000),
      headers: {
        'api-key': apiKey,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        sender,
        to: [{ email: message.to }],
        subject: message.subject,
        htmlContent: message.html,
        textContent: message.text,
      }),
    });

    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).trim();
      throw new Error(`HTTP ${response.status}${detail ? ` - ${detail.slice(0, 200)}` : ''}`);
    }
  }

  private getTransporter(): Transporter | undefined {
    const emailSettings = this.settingsService?.getCached().email;
    const host = emailSettings?.smtpHost?.trim() || this.configService.get<string>('MAIL_HOST')?.trim();
    const user = emailSettings?.smtpUser?.trim() || this.configService.get<string>('MAIL_USER')?.trim();
    const configuredPassword = emailSettings?.smtpPassword?.trim() || this.configService.get<string>('MAIL_PASSWORD')?.trim();
    const password = host?.toLowerCase() === 'smtp.gmail.com'
      ? configuredPassword?.replace(/\s+/g, '')
      : configuredPassword;
    if (!host || !user || !password) return undefined;

    const configuredPort = emailSettings?.smtpHost?.trim()
      ? emailSettings.smtpPort
      : Number(this.configService.get<string>('MAIL_PORT', '587'));
    const port = Number.isInteger(configuredPort) && configuredPort > 0 ? configuredPort : 587;
    const secure = emailSettings?.smtpHost?.trim()
      ? Boolean(emailSettings.smtpSecure)
      : this.configService.get<string>('MAIL_SECURE', 'false').toLowerCase() === 'true';

    const nextKey = `${host}:${port}:${secure}:${user}:${password}`;
    if (this.transporter && this.transporterKey === nextKey) {
      return this.transporter;
    }
    this.transporter = nodemailer.createTransport({ host, port, secure, connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 12_000, auth: { user, pass: password } });
    this.transporterKey = nextKey;
    return this.transporter;
  }
}

function parseEmailDate(value: Date | string | undefined): Date | undefined {
  if (!value) return undefined;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function truncateEmailTopic(value: string, maxLength: number): string {
  const trimmed = value.trim();
  if (trimmed.length <= maxLength) return trimmed;
  return `${trimmed.slice(0, maxLength - 3).trimEnd()}...`;
}

function formatEmailDateTime(value: Date | string | undefined, timeZone: string): string | undefined {
  const date = parseEmailDate(value);
  if (!date) return undefined;
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone,
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
      .format(date)
      .replace(',', '');
  } catch {
    return new Intl.DateTimeFormat('en-GB', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    })
      .format(date)
      .replace(',', '');
  }
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatMultilineHtml(value: string): string {
  return escapeHtml(value).replace(/\r\n|\r|\n/g, '<br />');
}

function sanitizeActionUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.toString() : undefined;
  } catch {
    return undefined;
  }
}

function parseBrevoSender(rawFrom: string, fallbackName?: string): { email: string; name?: string } {
  const trimmed = rawFrom.trim();
  const match = /^(.*?)<([^>]+)>$/.exec(trimmed);
  if (match) {
    const parsedName = match[1]?.trim().replace(/^["']|["']$/g, '');
    const email = match[2].trim();
    const name = parsedName || fallbackName?.trim();
    return name ? { email, name } : { email };
  }
  const name = fallbackName?.trim();
  return name ? { email: trimmed, name } : { email: trimmed };
}
