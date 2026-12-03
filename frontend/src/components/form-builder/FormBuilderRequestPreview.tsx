import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { MessageSquareText } from 'lucide-react'
import type { FormDefinition } from '../../types/workflow'
import { formatDateTime } from '../../utils/formatters'
import { DynamicFormRenderer } from '../dynamic-form'
import { SurfaceCard } from '../ui/SurfaceCard'
import './form-builder-preview.css'

interface FormBuilderRequestPreviewProps {
  formDefinition: FormDefinition
  createdAt: string
}

type ChatterTab = 'COMMENT' | 'HISTORY'

const commentMaxHeight = 170

export function FormBuilderRequestPreview({
  formDefinition,
  createdAt,
}: FormBuilderRequestPreviewProps) {
  const [chatterTab, setChatterTab] = useState<ChatterTab>('HISTORY')
  const [comment, setComment] = useState('')
  const commentInputRef = useRef<HTMLTextAreaElement>(null)
  const dynamicDefinition = useMemo<FormDefinition>(
    () => ({
      ...formDefinition,
      description: undefined,
      fields: formDefinition.fields,
    }),
    [formDefinition],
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
            systemAutoFillValues={{
              REQUEST_CODE: '#PHIẾU-MỚI',
              REQUEST_STATUS: 'Nháp',
              REQUESTER_EMPLOYEE_CODE: 'NV001',
              REQUESTER_FULL_NAME: 'Trần Chí Hào',
              REQUESTER_DEPARTMENT_NAME: 'Phòng Công nghệ thông tin',
              REQUESTER_WORK_UNIT_NAME: 'NexaSport',
              REQUESTER_POSITION_NAME: 'Chuyên viên phân tích nghiệp vụ',
              REQUESTER_ANNUAL_LEAVE_DAYS: 12,
              REQUESTER_DIRECT_MANAGER_NAME: 'Nguyễn Văn Minh',
              REQUESTER_EMAIL: 'tranchihao@nexasport.vn',
              REQUESTER_PHONE: '0901234567',
              CURRENT_DATE: createdAt.slice(0, 10),
            }}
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
                    <strong className="request-timeline-actor">Trần Chí Hào</strong>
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
