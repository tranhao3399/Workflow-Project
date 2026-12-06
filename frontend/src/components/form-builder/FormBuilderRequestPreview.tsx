import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Info, MessageSquareText } from 'lucide-react'
import { getCurrentUser } from '../../services/auth.service'
import type { AuthUser } from '../../types/auth'
import type { FormAutoFillSource, FormDefinition } from '../../types/workflow'
import { formatDateTime } from '../../utils/formatters'
import { DynamicFormRenderer } from '../dynamic-form'
import { SurfaceCard } from '../ui/SurfaceCard'
import './form-builder-preview.css'

interface FormBuilderRequestPreviewProps {
  formDefinition: FormDefinition
  createdAt: string
  currentUser?: AuthUser
}

type ChatterTab = 'COMMENT' | 'HISTORY'

const commentMaxHeight = 170

const fallbackSampleAutoFill: Partial<Record<FormAutoFillSource, unknown>> = {
  REQUESTER_EMPLOYEE_CODE: 'NV-001',
  REQUESTER_FULL_NAME: 'Nguyễn Minh Anh',
  REQUESTER_DEPARTMENT_NAME: 'Phòng Nhân sự',
  REQUESTER_WORK_UNIT_NAME: 'NexaSport',
  REQUESTER_POSITION_NAME: 'Chuyên viên',
  REQUESTER_ANNUAL_LEAVE_DAYS: 12,
  REQUESTER_DIRECT_MANAGER_NAME: 'Nguyễn Văn Minh',
  REQUESTER_EMAIL: 'minhanh@nexasport.vn',
  REQUESTER_PHONE: '0901234567',
}

function resolvePreviewAutoFill(
  user: AuthUser | undefined,
  createdAt: string,
): {
  hasEmployeeProfile: boolean
  actorName: string
  values: Partial<Record<FormAutoFillSource, unknown>>
} {
  const hasEmployeeProfile = Boolean(user?.employeeId || user?.employeeCode)
  const baseValues: Partial<Record<FormAutoFillSource, unknown>> = {
    REQUEST_CODE: '#PHIẾU-MỚI',
    REQUEST_STATUS: 'Nháp',
    CURRENT_DATE: createdAt.slice(0, 10),
  }

  if (!hasEmployeeProfile || !user) {
    return {
      hasEmployeeProfile: false,
      actorName: user?.fullName || 'Nguyễn Minh Anh',
      values: {
        ...baseValues,
        ...fallbackSampleAutoFill,
      },
    }
  }

  const leaveDays =
    user.annualLeave?.availableDays ?? user.annualLeave?.remainingDays ?? user.annualLeaveDays

  return {
    hasEmployeeProfile: true,
    actorName: user.fullName || user.email,
    values: {
      ...baseValues,
      REQUESTER_EMPLOYEE_CODE: user.employeeCode || 'NV-001',
      REQUESTER_FULL_NAME: user.fullName || user.email,
      ...(user.department ? { REQUESTER_DEPARTMENT_NAME: user.department } : {}),
      ...(user.workUnitName || user.department
        ? { REQUESTER_WORK_UNIT_NAME: user.workUnitName || user.department }
        : {}),
      ...(user.position ? { REQUESTER_POSITION_NAME: user.position } : {}),
      ...(leaveDays !== undefined ? { REQUESTER_ANNUAL_LEAVE_DAYS: leaveDays } : {}),
      ...(user.directManager?.fullName
        ? { REQUESTER_DIRECT_MANAGER_NAME: user.directManager.fullName }
        : {}),
      ...(user.workEmail || user.email
        ? { REQUESTER_EMAIL: user.workEmail || user.email }
        : {}),
      ...(user.phone ? { REQUESTER_PHONE: user.phone } : {}),
    },
  }
}

export function FormBuilderRequestPreview({
  formDefinition,
  createdAt,
  currentUser,
}: FormBuilderRequestPreviewProps) {
  const [chatterTab, setChatterTab] = useState<ChatterTab>('HISTORY')
  const [comment, setComment] = useState('')
  const [fetchedUser, setFetchedUser] = useState<AuthUser | null>(null)
  const commentInputRef = useRef<HTMLTextAreaElement>(null)
  const effectiveUser = fetchedUser ?? currentUser

  useEffect(() => {
    let cancelled = false
    void getCurrentUser()
      .then((user) => {
        if (!cancelled) {
          setFetchedUser(user)
        }
      })
      .catch(() => {
        // Giữ nguyên dữ liệu từ phiên hiện tại nếu làm mới hồ sơ thất bại.
      })
    return () => {
      cancelled = true
    }
  }, [])

  const dynamicDefinition = useMemo<FormDefinition>(
    () => ({
      ...formDefinition,
      description: undefined,
      fields: formDefinition.fields,
    }),
    [formDefinition],
  )

  const previewAutoFill = useMemo(
    () => resolvePreviewAutoFill(effectiveUser, createdAt),
    [effectiveUser, createdAt],
  )

  useLayoutEffect(() => {
    const input = commentInputRef.current
    if (!input || chatterTab !== 'COMMENT') return
    input.style.height = 'auto'
    const nextHeight = Math.min(input.scrollHeight, commentMaxHeight)
    input.style.height = `${nextHeight}px`
    input.style.overflowY = input.scrollHeight > commentMaxHeight ? 'auto' : 'hidden'
  }, [chatterTab, comment])

  return (
    <div className="form-builder-request-preview">
      <p className="form-preview-profile-note" role="status">
        <Info size={14} aria-hidden="true" />
        <span>
          {previewAutoFill.hasEmployeeProfile
            ? `Đang hiển thị dữ liệu tự điền theo hồ sơ tài khoản hiện tại (${previewAutoFill.actorName}${effectiveUser?.employeeCode ? ` · ${effectiveUser.employeeCode}` : ''}).`
            : 'Tài khoản hiện tại chưa gắn hồ sơ nhân viên — đang dùng dữ liệu mẫu chuẩn định dạng (NV-001).'}
        </span>
      </p>

      <section className="form-preview-sheet" aria-label="Tờ phiếu xem trước">
        <header className="form-preview-sheet-header">
          <div className="form-preview-heading-copy">
            <h2>{formDefinition.name}</h2>
            {formDefinition.description && <p>{formDefinition.description}</p>}
          </div>
        </header>

        <section className="form-preview-dynamic-fields" aria-label="Nội dung phiếu">
          <DynamicFormRenderer
            formDefinition={dynamicDefinition}
            mode="preview"
            systemAutoFillValues={previewAutoFill.values}
          />
        </section>
      </section>

      <aside className="form-preview-sidebar" aria-label="Trao đổi và lịch sử phiếu">
        <SurfaceCard className="request-history-card">
          <header className="request-chatter-heading">
            <div className="request-chatter-heading-title">
              <MessageSquareText size={16} aria-hidden="true" />
              <h2>Trao đổi &amp; Lịch sử</h2>
            </div>

            <div className="request-chatter-tabs" role="tablist" aria-label="Trao đổi và lịch sử thao tác">
              <button
                type="button"
                role="tab"
                aria-selected={chatterTab === 'HISTORY'}
                className={chatterTab === 'HISTORY' ? 'is-active' : undefined}
                onClick={() => setChatterTab('HISTORY')}
              >
                Lịch sử thao tác (1)
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={chatterTab === 'COMMENT'}
                className={chatterTab === 'COMMENT' ? 'is-active' : undefined}
                onClick={() => setChatterTab('COMMENT')}
              >
                Bình luận (0)
              </button>
            </div>
          </header>

          {chatterTab === 'COMMENT' ? (
            <div className="request-chatter-panel">
              <div className="request-comment-box">
                <textarea
                  ref={commentInputRef}
                  rows={2}
                  maxLength={2000}
                  value={comment}
                  placeholder="Nhập bình luận về phiếu..."
                  aria-label="Nội dung bình luận"
                  onChange={(event) => setComment(event.target.value)}
                />
                <div className="request-comment-box-actions">
                  <button
                    type="button"
                    className="primary-button compact-button"
                    disabled={!comment.trim()}
                  >
                    Gửi
                  </button>
                </div>
              </div>
              <p className="request-history-empty">Chưa có bình luận nào.</p>
            </div>
          ) : (
            <ol className="request-timeline">
              <li className="is-tone-info">
                <span className="request-timeline-marker" aria-hidden="true" />
                <div>
                  <span className="request-timeline-summary">
                    <strong className="request-timeline-actor">{previewAutoFill.actorName}</strong>
                    {' tạo phiếu nháp'}
                  </span>
                  <time>{formatDateTime(createdAt, 'date-first')}</time>
                </div>
              </li>
            </ol>
          )}
        </SurfaceCard>
      </aside>
    </div>
  )
}
