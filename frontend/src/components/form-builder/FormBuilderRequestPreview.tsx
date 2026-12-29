import { formatAutoFillDate } from '../../utils/dynamic-form'
import { RequestContentHeader } from '../requests/RequestContentHeader'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { MessageSquareText } from 'lucide-react'
import { getCurrentUser } from '../../services/auth.service'
import type { AuthUser } from '../../types/auth'
import type { FormAutoFillSource, FormDefinition } from '../../types/workflow'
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
): {
  hasEmployeeProfile: boolean
  values: Partial<Record<FormAutoFillSource, unknown>>
} {
  const hasEmployeeProfile = Boolean(user?.employeeId || user?.employeeCode)
  const baseValues: Partial<Record<FormAutoFillSource, unknown>> = {
    REQUEST_CODE: '#PHIẾU-MỚI',
    REQUEST_STATUS: 'Nháp',
  }

  if (!hasEmployeeProfile || !user) {
    return {
      hasEmployeeProfile: false,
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
    () => resolvePreviewAutoFill(effectiveUser),
    [effectiveUser],
  )
  const previewDates = useMemo(
    () => Object.fromEntries(formDefinition.fields.flatMap((field) =>
      field.autoFill?.source === 'CURRENT_DATE' || field.autoFill?.source === 'REQUEST_SUBMISSION_DATE'
        ? [[field.key, formatAutoFillDate(field.type, new Date(createdAt))]]
        : [],
    )),
    [formDefinition.fields, createdAt],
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
      <section className="form-preview-sheet" aria-label="Tờ phiếu xem trước">
        <RequestContentHeader className="form-preview-sheet-header" />

        <section className="form-preview-dynamic-fields" aria-label="Nội dung phiếu">
          <DynamicFormRenderer
            formDefinition={dynamicDefinition}
            mode="preview"
            initialValues={previewDates}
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
                Lịch sử thao tác (0)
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
                    disabled
                    title="Không thể gửi bình luận trong chế độ xem trước."
                  >
                    Gửi
                  </button>
                </div>
              </div>
              <p className="request-history-empty">Chưa có bình luận nào.</p>
            </div>
          ) : (
            <p className="request-history-empty">
              Chưa có lịch sử thao tác trong chế độ xem trước.
            </p>
          )}
        </SurfaceCard>
      </aside>
    </div>
  )
}
