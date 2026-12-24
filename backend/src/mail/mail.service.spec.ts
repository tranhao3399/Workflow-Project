import { ConfigService } from '@nestjs/config';
import nodemailer, { type Transporter } from 'nodemailer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MailService } from './mail.service.js';

function createConfig(values: Record<string, string>): ConfigService {
  return {
    get: vi.fn((key: string, fallback?: string) => values[key] ?? fallback),
  } as unknown as ConfigService;
}

describe('MailService', () => {
  it('given a service-task notification to accounting, when sending its email, then use the notification prefix instead of requesting approval', async () => {
    const sendMail = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(nodemailer, 'createTransport').mockReturnValue({ sendMail } as unknown as Transporter);
    const service = new MailService(createConfig({ MAIL_HOST: 'smtp.example.com', MAIL_USER: 'sender@example.com', MAIL_PASSWORD: 'private', MAIL_FROM: 'sender@example.com' }));
    await service.sendRequestNotification({
      toEmail: 'accountant@example.com', type: 'WORKFLOW', title: 'Thông báo kế toán chi tiền', message: 'Phiếu đã được phê duyệt.',
      requestNo: 'REQ-TEST-001', stepName: 'Thông báo kế toán chi tiền',
    });
    expect(sendMail.mock.calls[0][0].subject).toMatch(/^\[Thông báo\]/);
    expect(sendMail.mock.calls[0][0].subject).not.toContain('Cần phê duyệt');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('given a formatted Gmail app password, when sending a reset OTP, then remove display spaces before SMTP authentication', async () => {
    const sendMail = vi.fn().mockResolvedValue(undefined);
    const createTransport = vi.spyOn(nodemailer, 'createTransport').mockReturnValue({ sendMail } as unknown as Transporter);
    const service = new MailService(createConfig({
      MAIL_HOST: 'smtp.gmail.com',
      MAIL_PORT: '587',
      MAIL_SECURE: 'false',
      MAIL_USER: 'sender@example.com',
      MAIL_PASSWORD: 'abcd efgh ijkl mnop',
      MAIL_FROM: 'sender@example.com',
    }));

    await expect(service.sendPasswordResetOtp('employee@example.com', '123456')).resolves.toBe(true);
    expect(createTransport).toHaveBeenCalledWith(expect.objectContaining({
      auth: { user: 'sender@example.com', pass: 'abcdefghijklmnop' },
    }));
  });

  it('given a non-Gmail SMTP password with spaces, when creating the transporter, then preserve its internal spaces', async () => {
    const sendMail = vi.fn().mockResolvedValue(undefined);
    const createTransport = vi.spyOn(nodemailer, 'createTransport').mockReturnValue({ sendMail } as unknown as Transporter);
    const service = new MailService(createConfig({
      MAIL_HOST: 'smtp.example.com',
      MAIL_PORT: '587',
      MAIL_SECURE: 'false',
      MAIL_USER: 'sender@example.com',
      MAIL_PASSWORD: 'valid password value',
      MAIL_FROM: 'sender@example.com',
    }));

    await expect(service.sendPasswordResetOtp('employee@example.com', '123456')).resolves.toBe(true);
    expect(createTransport).toHaveBeenCalledWith(expect.objectContaining({
      auth: { user: 'sender@example.com', pass: 'valid password value' },
    }));
  });

  it('given a request notification payload, when sending mail, then format escaped HTML and include the request link', async () => {
    const sendMail = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(nodemailer, 'createTransport').mockReturnValue({ sendMail } as unknown as Transporter);
    const service = new MailService(createConfig({
      MAIL_HOST: 'smtp.example.com',
      MAIL_PORT: '587',
      MAIL_SECURE: 'false',
      MAIL_USER: 'sender@example.com',
      MAIL_PASSWORD: 'secret',
      MAIL_FROM: 'NexaSport <noreply@example.com>',
    }));

    await expect(service.sendRequestNotification({
      toEmail: 'approver@example.com',
      recipientName: 'Nguyễn <Admin>',
      type: 'APPROVAL',
      title: 'Bạn có phiếu cần phê duyệt',
      message: 'Phiếu REQ-2026-001 đang chờ bạn xử lý.',
      requestNo: 'REQ-2026-001',
      requestTitle: 'Mượn thiết bị',
      formName: 'Nghỉ phép năm',
      requesterName: 'Trần Văn A',
      requesterDepartment: 'Phòng Kỹ thuật',
      stepName: 'Quản lý trực tiếp duyệt',
      statusLabel: 'Đang xử lý',
      assignedAt: new Date('2026-11-30T13:32:00.000Z'),
      dueAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      actionUrl: 'http://localhost:5173/requests/123?from=approval-inbox',
    })).resolves.toBe(true);

    expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({
      from: 'NexaSport <noreply@example.com>',
      to: 'approver@example.com',
      subject: '[Cần phê duyệt] REQ-2026-001 - Nghỉ phép năm',
      html: expect.stringContaining('Nguyễn &lt;Admin&gt;'),
      text: expect.stringContaining('Xem và phê duyệt: http://localhost:5173/requests/123?from=approval-inbox'),
    }));
    const sent = sendMail.mock.calls[0]?.[0] as { html: string };
    expect(sent.html).toContain('http://localhost:5173/requests/123?from=approval-inbox');
    expect(sent.html).toContain('<strong>Trần Văn A</strong> vừa gửi một phiếu yêu cầu mới và đang chờ bạn xử lý tại bước <strong>Quản lý trực tiếp duyệt</strong>.');
    expect(sent.html).toContain('Thời gian nhận bước');
    expect(sent.html).toContain('30/11/2026 20:32');
    expect(sent.html).toContain('Hạn phê duyệt');
    expect(sent.html).toContain('Xem và phê duyệt');
    expect(sent.html).toContain('word-break:break-word');
    expect(sent.html).not.toContain('ui-monospace');
    expect(sent.html).not.toContain('border-top:3px solid');
    expect(sent.html).not.toContain('>Trạng thái<');
    expect(sent.html).not.toContain('Đã quá hạn');
  });

  it('given an overdue SLA notification with a long title, when sending mail, then truncates subject topic and highlights overdue dueAt in red', async () => {
    const sendMail = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(nodemailer, 'createTransport').mockReturnValue({ sendMail } as unknown as Transporter);
    const service = new MailService(createConfig({
      MAIL_HOST: 'smtp.example.com',
      MAIL_PORT: '587',
      MAIL_SECURE: 'false',
      MAIL_USER: 'sender@example.com',
      MAIL_PASSWORD: 'secret',
      MAIL_FROM: 'NexaSport <noreply@example.com>',
    }));

    await expect(service.sendRequestNotification({
      toEmail: 'approver@example.com',
      recipientName: 'Trần Duyệt',
      type: 'SLA',
      title: 'Phiếu chờ phê duyệt đã quá hạn',
      message: 'Phiếu quá hạn',
      requestNo: 'MUONTHIETBI-000003',
      requestTitle: 'Mượn thiết bị phục vụ công tác kiểm thử hệ thống doanh nghiệp dài hơn bốn mươi lăm ký tự',
      formName: 'Mượn thiết bị',
      requesterName: 'Trần Thanh Hải',
      stepName: 'Phê duyệt',
      assignedAt: new Date('2026-11-29T13:32:00.000Z'),
      dueAt: new Date('2026-11-30T14:32:00.000Z'),
      actionUrl: 'http://localhost:5173/requests/123?from=approval-inbox',
    })).resolves.toBe(true);

    const sent = sendMail.mock.calls[0]?.[0] as { subject: string; html: string };
    expect(sent.subject).toBe('[Quá hạn duyệt] MUONTHIETBI-000003 - Mượn thiết bị');
    expect(sent.subject.length).toBeLessThan(80);
    expect(sent.html).toContain('Phiếu chờ phê duyệt đã quá hạn');
    expect(sent.html).toContain('30/11/2026 21:32 · Đã quá hạn');
    expect(sent.html).toContain('color:#b91c1c');
    expect(sent.html).toContain('Xem và phê duyệt');

    await expect(service.sendRequestNotification({
      toEmail: 'approver@example.com',
      type: 'APPROVAL',
      title: 'Bạn có phiếu cần phê duyệt',
      message: 'Phiếu quá dài',
      requestNo: 'MUONTHIETBI-000004',
      requestTitle: 'Mượn thiết bị phục vụ công tác kiểm thử hệ thống doanh nghiệp dài hơn bốn mươi hai ký tự',
      stepName: 'Phê duyệt',
    })).resolves.toBe(true);
    const fallbackSent = sendMail.mock.calls[1]?.[0] as { subject: string };
    expect(fallbackSent.subject).toMatch(/^\[Cần phê duyệt\] MUONTHIETBI-000004 - .+\.\.\.$/);
    expect(fallbackSent.subject.length).toBeLessThan(85);
  });

  it('given rejected and revision decision emails with comments, when sending mail, then render the corresponding reason quote block in HTML and text', async () => {
    const sendMail = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(nodemailer, 'createTransport').mockReturnValue({ sendMail } as unknown as Transporter);
    const service = new MailService(createConfig({
      MAIL_HOST: 'smtp.example.com',
      MAIL_PORT: '587',
      MAIL_SECURE: 'false',
      MAIL_USER: 'sender@example.com',
      MAIL_PASSWORD: 'secret',
      MAIL_FROM: 'NexaSport <noreply@example.com>',
    }));

    await expect(service.sendRequestNotification({
      toEmail: 'requester@example.com',
      recipientName: 'Trần Thanh Hải',
      type: 'DECISION',
      title: 'Phiếu đã bị từ chối',
      message: 'Phiếu MUONTHIETBI-000003 đã bị từ chối.',
      requestNo: 'MUONTHIETBI-000003',
      requestTitle: 'Mượn thiết bị',
      stepName: 'Phê duyệt',
      statusLabel: 'Đã từ chối',
      decisionResult: 'REJECTED',
      decisionComment: 'Kho không còn laptop dự phòng.\nVui lòng đổi sang tuần sau.',
      actorName: 'Dương Khánh Huy',
      actionUrl: 'http://localhost:5173/requests/123',
    })).resolves.toBe(true);

    const rejectedMail = sendMail.mock.calls[0]?.[0] as { subject: string; html: string; text: string };
    expect(rejectedMail.subject).toContain('[Đã từ chối]');
    expect(rejectedMail.html).toContain('Lý do từ chối');
    expect(rejectedMail.html).toContain('Kho không còn laptop dự phòng.<br />Vui lòng đổi sang tuần sau.');
    expect(rejectedMail.html).toContain('Người từ chối: Dương Khánh Huy');
    expect(rejectedMail.text).toContain('Người từ chối: Dương Khánh Huy');
    expect(rejectedMail.html.match(/Người từ chối:/g)).toHaveLength(1);
    expect(rejectedMail.text).toContain('Lý do từ chối: Kho không còn laptop dự phòng.\nVui lòng đổi sang tuần sau.');

    await expect(service.sendRequestNotification({
      toEmail: 'requester@example.com',
      type: 'REVISION',
      title: 'Phiếu cần bổ sung thông tin',
      message: 'Phiếu MUONTHIETBI-000003 cần bổ sung.',
      requestNo: 'MUONTHIETBI-000003',
      stepName: 'Phê duyệt',
      decisionResult: 'REVISION_REQUESTED',
      decisionComment: 'Bổ sung mã tài sản thiết bị cần mượn.',
      actorName: 'Dương Khánh Huy',
    })).resolves.toBe(true);

    const revisionMail = sendMail.mock.calls[1]?.[0] as { subject: string; html: string; text: string };
    expect(revisionMail.subject).toBe('[Yêu cầu bổ sung] MUONTHIETBI-000003 - Phiếu cần bổ sung thông tin');
    expect(revisionMail.html).toContain('Nội dung cần bổ sung');
    expect(revisionMail.html).toContain('Người yêu cầu bổ sung: Dương Khánh Huy');
    expect(revisionMail.text).toContain('Người yêu cầu bổ sung: Dương Khánh Huy');
    expect(revisionMail.html).not.toContain('text-transform:uppercase;letter-spacing:0.04em');
    expect(revisionMail.html).toContain('Bổ sung mã tài sản thiết bị cần mượn.');
    expect(revisionMail.text).toContain('Nội dung cần bổ sung: Bổ sung mã tài sản thiết bị cần mượn.');
  });

  it('given an approved email, when decisionComment is present or empty, then render Ghi chú only if non-empty', async () => {
    const sendMail = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(nodemailer, 'createTransport').mockReturnValue({ sendMail } as unknown as Transporter);
    const service = new MailService(createConfig({
      MAIL_HOST: 'smtp.example.com',
      MAIL_PORT: '587',
      MAIL_SECURE: 'false',
      MAIL_USER: 'sender@example.com',
      MAIL_PASSWORD: 'secret',
      MAIL_FROM: 'NexaSport <noreply@example.com>',
    }));

    await expect(service.sendRequestNotification({
      toEmail: 'requester@example.com',
      type: 'DECISION',
      title: 'Phiếu đã được phê duyệt',
      message: 'Phiếu REQ-1 đã được phê duyệt.',
      statusLabel: 'Đã phê duyệt',
      decisionResult: 'APPROVED',
      decisionComment: '   ',
      actorName: 'Dương Khánh Huy',
    })).resolves.toBe(true);

    const approvedWithoutComment = sendMail.mock.calls[0]?.[0] as { html: string; text: string };
    expect(approvedWithoutComment.html).not.toContain('Ghi chú');
    expect(approvedWithoutComment.html).toContain('Người phê duyệt: Dương Khánh Huy');
    expect(approvedWithoutComment.text).toContain('Người phê duyệt: Dương Khánh Huy');
    expect(approvedWithoutComment.text).not.toContain('Ghi chú:');

    await expect(service.sendRequestNotification({
      toEmail: 'requester@example.com',
      type: 'DECISION',
      title: 'Phiếu đã được phê duyệt',
      message: 'Phiếu REQ-1 đã được phê duyệt.',
      statusLabel: 'Đã phê duyệt',
      decisionResult: 'APPROVED',
      decisionComment: 'Đồng ý cấp máy trong 5 ngày làm việc.',
      actorName: 'Dương Khánh Huy',
    })).resolves.toBe(true);

    const approvedWithComment = sendMail.mock.calls[1]?.[0] as { html: string; text: string };
    expect(approvedWithComment.html).toContain('Ghi chú');
    expect(approvedWithComment.html).toContain('Đồng ý cấp máy trong 5 ngày làm việc.');
    expect(approvedWithComment.text).toContain('Ghi chú: Đồng ý cấp máy trong 5 ngày làm việc.');
  });

  it('given missing SMTP configuration, when sending request notification, then return false without throwing', async () => {
    const service = new MailService(createConfig({}));

    await expect(service.sendRequestNotification({
      toEmail: 'approver@example.com',
      type: 'DECISION',
      title: 'Phiếu đã được phê duyệt',
      message: 'Phiếu REQ-2026-001 đã được phê duyệt.',
    })).resolves.toBe(false);
  });

  it('given SYSTEM notification type, when email.enabled is true or false, then dispatches or skips based solely on master email.enabled flag', async () => {
    const sendMail = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(nodemailer, 'createTransport').mockReturnValue({ sendMail } as unknown as Transporter);
    let enabled = true;
    const settingsService = {
      getCached: vi.fn(() => ({
        general: { companyName: 'NexaSport', systemName: 'Workflow', timezone: 'Asia/Ho_Chi_Minh', supportEmail: '' },
        email: {
          enabled,
          smtpHost: 'smtp.example.com',
          smtpPort: 587,
          smtpSecure: false,
          smtpUser: 'sender@example.com',
          smtpPassword: 'secret',
          fromEmail: 'noreply@example.com',
          fromName: 'NexaSport Workflow',
          events: {
            approvalAssigned: false,
            revisionRequested: false,
            decisionCompleted: false,
            slaOverdue: false,
          },
        },
      })),
    };
    const service = new MailService(createConfig({}), settingsService as never);

    await expect(service.sendRequestNotification({
      toEmail: 'cc@example.com',
      type: 'SYSTEM',
      title: 'Thông báo kế toán',
      message: '[REQ-009] Đã chốt phiếu.',
      requestNo: 'REQ-009',
    })).resolves.toBe(true);
    expect(sendMail).toHaveBeenCalledTimes(1);

    enabled = false;
    await expect(service.sendRequestNotification({
      toEmail: 'cc@example.com',
      type: 'SYSTEM',
      title: 'Thông báo kế toán',
      message: '[REQ-009] Đã chốt phiếu.',
      requestNo: 'REQ-009',
    })).resolves.toBe(false);
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it('given BREVO_API_KEY configured, when sending password reset OTP, then sends via Brevo HTTPS API instead of SMTP', async () => {
    const createTransport = vi.spyOn(nodemailer, 'createTransport');
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ messageId: '<brevo-1@example.com>' }), { status: 201 }),
    );
    const service = new MailService(createConfig({
      BREVO_API_KEY: 'xkeysib-test-key',
      MAIL_HOST: 'smtp.gmail.com',
      MAIL_USER: 'sender@example.com',
      MAIL_PASSWORD: 'ignored-when-brevo-is-set',
      MAIL_FROM: '"NexaSport" <nexasport9@gmail.com>',
    }));

    await expect(service.sendPasswordResetOtp('employee@example.com', '654321')).resolves.toBe(true);
    expect(createTransport).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.brevo.com/v3/smtp/email',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({ 'api-key': 'xkeysib-test-key' }),
      }),
    );
    const payload = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as {
      sender: { email: string; name?: string };
      to: Array<{ email: string }>;
      subject: string;
      textContent: string;
    };
    expect(payload.sender).toEqual({ email: 'nexasport9@gmail.com', name: 'NexaSport' });
    expect(payload.to).toEqual([{ email: 'employee@example.com' }]);
    expect(payload.textContent).toContain('654321');
  });

  it('given BREVO_API_KEY returning HTTP 401, when running sendTestEmail, then returns sent=false with Brevo HTTP diagnostic', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ message: 'Key not found' }), { status: 401 }),
    );
    const service = new MailService(createConfig({
      BREVO_API_KEY: 'invalid-key',
      MAIL_FROM: 'NexaSport <nexasport9@gmail.com>',
    }));

    const result = await service.sendTestEmail('admin@example.com', 'Hào');
    expect(result.sent).toBe(false);
    expect(result.message).toContain('Brevo');
    expect(result.message).toContain('HTTP 401');
  });

  it('given MAIL_WEBHOOK_URL configured, when sending password reset OTP, then posts payload with secret to webhook instead of SMTP', async () => {
    const createTransport = vi.spyOn(nodemailer, 'createTransport');
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), { status: 200 }),
    );
    const service = new MailService(createConfig({
      MAIL_WEBHOOK_URL: 'https://script.google.com/macros/s/demo-id/exec',
      MAIL_WEBHOOK_SECRET: 'hook-secret-123',
      MAIL_HOST: 'smtp.gmail.com',
      MAIL_USER: 'sender@example.com',
      MAIL_PASSWORD: 'ignored-when-webhook-is-set',
    }));

    await expect(service.sendPasswordResetOtp('employee@example.com', '987654')).resolves.toBe(true);
    expect(createTransport).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledWith(
      'https://script.google.com/macros/s/demo-id/exec',
      expect.objectContaining({
        method: 'POST',
        redirect: 'follow',
      }),
    );
    const payload = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as {
      secret?: string;
      to: string;
      text: string;
      fromName?: string;
    };
    expect(payload.secret).toBe('hook-secret-123');
    expect(payload.to).toBe('employee@example.com');
    expect(payload.text).toContain('987654');
    expect(payload.fromName).toBe('NexaSport Workflow');
  });

  it('given MAIL_WEBHOOK_URL returning ok=false, when running sendTestEmail, then surfaces webhook error message', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: false, error: 'Unauthorized' }), { status: 200 }),
    );
    const service = new MailService(createConfig({
      MAIL_WEBHOOK_URL: 'https://script.google.com/macros/s/demo-id/exec',
      MAIL_WEBHOOK_SECRET: 'wrong-secret',
    }));

    const result = await service.sendTestEmail('admin@example.com', 'Hào');
    expect(result.sent).toBe(false);
    expect(result.message).toContain('Mail Webhook');
    expect(result.message).toContain('Unauthorized');
  });

  it('given a resubmission-only email without an assigned task, when sending, then uses informational copy and preserves the resubmission timestamp', async () => {
    const sendMail = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(nodemailer, 'createTransport').mockReturnValue({ sendMail } as unknown as Transporter);
    const service = new MailService(createConfig({
      MAIL_HOST: 'smtp.example.com',
      MAIL_PORT: '587',
      MAIL_SECURE: 'false',
      MAIL_USER: 'sender@example.com',
      MAIL_PASSWORD: 'secret',
      MAIL_FROM: 'NexaSport <noreply@example.com>',
    }));

    await expect(service.sendRequestNotification({
      toEmail: 'accountant@example.com',
      recipientName: 'Trần Chí Hào',
      type: 'REVISION',
      notificationAction: 'RESUBMITTED',
      title: 'Phiếu đã được gửi lại',
      message: 'Trần Minh Hào vừa gửi lại Đề xuất thanh toán chi phí (DE_XUAT_THANH_TOAN-000003) sau khi bổ sung thông tin.',
      requestNo: 'DE_XUAT_THANH_TOAN-000003',
      formName: 'Đề xuất thanh toán chi phí',
      requestTitle: 'Đề xuất thanh toán chi phí',
      requesterName: 'Trần Minh Hào',
      stepName: 'Kế toán kiểm tra chứng từ',
      statusLabel: 'Đang xử lý',
      submittedAt: new Date('2026-12-08T07:07:00.000Z'),
      resubmittedAt: new Date('2026-12-08T08:12:00.000Z'),
      actionUrl: 'http://localhost:5173/requests/123',
    })).resolves.toBe(true);

    const sent = sendMail.mock.calls[0]?.[0] as { subject: string; html: string; text: string };
    expect(sent.subject).toBe('[Đã gửi lại] DE_XUAT_THANH_TOAN-000003 - Đề xuất thanh toán chi phí');
    expect(sent.html).toContain(
      '<strong>Trần Minh Hào</strong> đã bổ sung thông tin và gửi lại phiếu yêu cầu. Phiếu đang ở bước <strong>Kế toán kiểm tra chứng từ</strong>.',
    );
    expect(sent.html).not.toContain('Phiếu yêu cầu của bạn cần bổ sung thông tin');
    expect(sent.html).not.toContain('Vui lòng kiểm tra và tiếp tục xử lý');
    expect(sent.html).not.toContain('Xem và phê duyệt');
    expect(sent.html).toContain('Thời gian gửi lại');
    expect(sent.html).toContain('08/12/2026 15:12');
    expect(sent.html).not.toContain('08/12/2026 14:07');
    expect(sent.html).toContain('>Biểu mẫu<');
    expect(sent.html).not.toContain('>Tiêu đề phiếu<');
    expect(sent.text).toContain('Thời gian gửi lại: 08/12/2026 15:12');
    expect(sent.text).not.toContain('Tiêu đề phiếu:');
  });

  it.each(['APPROVAL', 'REVISION'] as const)('renders a combined resubmission/assignment email through the allowed %s email channel', async type => {
    const sendMail = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(nodemailer, 'createTransport').mockReturnValue({ sendMail } as unknown as Transporter);
    const service = new MailService(createConfig({ MAIL_HOST: 'smtp.example.test', MAIL_PORT: '587', MAIL_USER: 'sender@example.test', MAIL_PASSWORD: 'test', MAIL_FROM: 'sender@example.test' }));
    await service.sendRequestNotification({ toEmail: 'reviewer@example.test', type, notificationAction: 'RESUBMITTED_FOR_APPROVAL', title: 'Phiếu đã được bổ sung và gửi lại', message: 'Sender resubmitted', requesterName: 'Người gửi <An>', requestNo: 'REQ-123', requestTitle: 'Mua sắm', stepName: 'Kế toán kiểm tra', assignedAt: new Date('2026-12-24T01:00:00Z'), resubmittedAt: new Date('2026-12-24T01:00:00Z'), actionUrl: 'https://workflow.example.test/requests/request?from=approval-inbox&taskId=task-2' });
    const sent = sendMail.mock.calls[0][0] as { html: string; text: string; subject: string };
    expect(sent.html).toContain('Phiếu đã được bổ sung và gửi lại');
    expect(sent.html).toContain('Người gửi &lt;An&gt;');
    expect(sent.html).toContain('đang chờ bạn phê duyệt tại bước');
    expect(sent.html).toContain('Xem và phê duyệt');
    expect(sent.html).toContain('taskId=task-2');
    expect(sent.text).toContain('Người gửi <An> đã bổ sung và gửi lại');
    expect(sent.text).toContain('Kế toán kiểm tra');
    expect(sent.subject).toContain('REQ-123');
    expect(sent.subject).toContain('Phiếu đã được bổ sung và gửi lại');
  });

  it('given workflow service task and reassigned approval emails, when sending, then formats [Thông báo] and [Chuyển giao phê duyệt] subjects cleanly', async () => {
    const sendMail = vi.fn().mockResolvedValue(undefined);
    vi.spyOn(nodemailer, 'createTransport').mockReturnValue({ sendMail } as unknown as Transporter);
    const service = new MailService(createConfig({
      MAIL_HOST: 'smtp.example.com',
      MAIL_PORT: '587',
      MAIL_SECURE: 'false',
      MAIL_USER: 'sender@example.com',
      MAIL_PASSWORD: 'secret',
      MAIL_FROM: 'NexaSport <noreply@example.com>',
    }));

    await expect(service.sendRequestNotification({
      toEmail: 'accountant@example.com',
      recipientName: 'Trần Chí Hào',
      type: 'WORKFLOW',
      title: 'Phiếu thanh toán chi phí đã được duyệt',
      message: 'Phiếu DE_XUAT_THANH_TOAN-000004 đã được phê duyệt.',
      requestNo: 'DE_XUAT_THANH_TOAN-000004',
      formName: 'Đề xuất thanh toán chi phí',
      requestTitle: 'Đề xuất thanh toán chi phí',
      stepName: 'Thông báo Kế toán',
    })).resolves.toBe(true);

    await expect(service.sendRequestNotification({
      toEmail: 'delegate@example.com',
      recipientName: 'Lê Quản Lý',
      type: 'APPROVAL',
      notificationAction: 'REASSIGNED',
      actorName: 'Người giao <An>',
      decisionComment: 'Đi công tác',
      title: 'Bạn được chuyển giao một task phê duyệt',
      message: 'Trần Minh Hào — DE_XUAT_THANH_TOAN-000004 được chuyển cho bạn.',
      requestNo: 'DE_XUAT_THANH_TOAN-000004',
      formName: 'Đề xuất thanh toán chi phí',
      requesterName: 'Trần Minh Hào',
      stepName: 'Quản lý phê duyệt',
    })).resolves.toBe(true);

    const workflowMail = sendMail.mock.calls[0]?.[0] as { subject: string };
    const reassignedMail = sendMail.mock.calls[1]?.[0] as { subject: string; html: string; text: string };
    expect(workflowMail.subject).toBe(
      '[Thông báo] DE_XUAT_THANH_TOAN-000004 - Phiếu thanh toán chi phí đã được duyệt',
    );
    expect(reassignedMail.subject).toBe(
      '[Chuyển giao phê duyệt] DE_XUAT_THANH_TOAN-000004 - Đề xuất thanh toán chi phí',
    );
    expect(reassignedMail.html).toContain('vừa được chuyển giao cho bạn xử lý');
    expect(reassignedMail.html).toContain('Lý do chuyển giao');
    expect(reassignedMail.html).toContain('Người chuyển giao: Người giao &lt;An&gt;');
    expect(reassignedMail.text).toContain('Người chuyển giao: Người giao <An>');
    expect(reassignedMail.html).toContain('font-size:11.5px');
    expect(reassignedMail.html).not.toContain('Người xử lý:');
  });
});
