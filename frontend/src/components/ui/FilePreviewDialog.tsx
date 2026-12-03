import { useEffect, useRef, useState, type PointerEvent, type SyntheticEvent } from 'react'
import { createPortal } from 'react-dom'
import { ChevronLeft, ChevronRight, Download, RotateCw, X, ZoomIn, ZoomOut } from 'lucide-react'

interface FilePreviewDialogProps {
  fileName: string
  mimeType: string
  url: string | null
  isLoading?: boolean
  error?: string
  fileSize?: string
  currentIndex?: number
  totalCount?: number
  onPrev?: () => void
  onNext?: () => void
  onDownload?: () => void
  onClose: () => void
}

const MIN_ZOOM = 25
const MAX_ZOOM = 300
const ZOOM_STEP = 25

export function FilePreviewDialog({
  fileName,
  mimeType,
  url,
  isLoading = false,
  error,
  fileSize,
  currentIndex,
  totalCount,
  onPrev,
  onNext,
  onDownload,
  onClose,
}: FilePreviewDialogProps) {
  const [zoom, setZoom] = useState(100)
  const [rotation, setRotation] = useState(0)
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null)
  const [canvasSize, setCanvasSize] = useState<{ width: number; height: number } | null>(null)
  const [isDragging, setIsDragging] = useState(false)
  const canvasRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{ startX: number; startY: number; scrollLeft: number; scrollTop: number } | null>(null)
  const isPdf = mimeType === 'application/pdf'

  function zoomIn() {
    setZoom((current) => Math.min(MAX_ZOOM, current + ZOOM_STEP))
  }

  function zoomOut() {
    setZoom((current) => Math.max(MIN_ZOOM, current - ZOOM_STEP))
  }

  function rotateRight() {
    setRotation((current) => (current + 90) % 360)
  }

  function resetView() {
    setZoom(100)
    setRotation(0)
  }

  useEffect(() => {
    const node = canvasRef.current
    if (!node) return
    const updateSize = () => {
      setCanvasSize({ width: node.clientWidth, height: node.clientHeight })
    }
    updateSize()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(updateSize)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
      } else if (event.key === 'ArrowLeft' && onPrev) {
        event.preventDefault()
        onPrev()
      } else if (event.key === 'ArrowRight' && onNext) {
        event.preventDefault()
        onNext()
      } else if (!isPdf && url) {
        if (event.key === '+' || event.key === '=') {
          event.preventDefault()
          setZoom((current) => Math.min(MAX_ZOOM, current + ZOOM_STEP))
        } else if (event.key === '-') {
          event.preventDefault()
          setZoom((current) => Math.max(MIN_ZOOM, current - ZOOM_STEP))
        } else if (event.key === '0') {
          event.preventDefault()
          setZoom(100)
          setRotation(0)
        } else if (event.key === 'r' || event.key === 'R') {
          event.preventDefault()
          setRotation((current) => (current + 90) % 360)
        }
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [isPdf, onClose, onNext, onPrev, url])

  const isSideways = rotation % 180 !== 0
  let stageStyle: { width: string; height: string } | undefined
  let imageStyle: { width: string; height: string; transform: string } | undefined
  if (!isPdf && naturalSize && canvasSize) {
    const rotW = isSideways ? naturalSize.height : naturalSize.width
    const rotH = isSideways ? naturalSize.width : naturalSize.height
    const availW = Math.max(160, canvasSize.width - 48)
    const availH = Math.max(160, canvasSize.height - 48)
    const fitScale = Math.min(1, availW / rotW, availH / rotH)
    const scale = fitScale * (zoom / 100)
    const stageW = Math.max(1, Math.round(rotW * scale))
    const stageH = Math.max(1, Math.round(rotH * scale))
    const imgW = Math.max(1, Math.round(naturalSize.width * scale))
    const imgH = Math.max(1, Math.round(naturalSize.height * scale))
    stageStyle = { width: `${stageW}px`, height: `${stageH}px` }
    imageStyle = {
      width: `${imgW}px`,
      height: `${imgH}px`,
      transform: `translate(-50%, -50%) rotate(${rotation}deg)`,
    }
  }

  const canPan = Boolean(!isPdf && url && (zoom > 100 || (stageStyle && canvasSize && (parseInt(stageStyle.width, 10) > canvasSize.width - 32 || parseInt(stageStyle.height, 10) > canvasSize.height - 32))))

  function handleImageLoad(event: SyntheticEvent<HTMLImageElement>) {
    const img = event.currentTarget
    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
      setNaturalSize({ width: img.naturalWidth, height: img.naturalHeight })
    }
  }

  function handlePointerDown(event: PointerEvent<HTMLDivElement>) {
    if (!canPan || !canvasRef.current || event.button !== 0) return
    event.preventDefault()
    canvasRef.current.setPointerCapture(event.pointerId)
    dragRef.current = {
      startX: event.clientX,
      startY: event.clientY,
      scrollLeft: canvasRef.current.scrollLeft,
      scrollTop: canvasRef.current.scrollTop,
    }
    setIsDragging(true)
  }

  function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
    const drag = dragRef.current
    const node = canvasRef.current
    if (!drag || !node) return
    node.scrollLeft = drag.scrollLeft - (event.clientX - drag.startX)
    node.scrollTop = drag.scrollTop - (event.clientY - drag.startY)
  }

  function handlePointerUp(event: PointerEvent<HTMLDivElement>) {
    if (!dragRef.current) return
    dragRef.current = null
    setIsDragging(false)
    if (canvasRef.current?.hasPointerCapture(event.pointerId)) {
      canvasRef.current.releasePointerCapture(event.pointerId)
    }
  }

  const showPager = typeof currentIndex === 'number' && typeof totalCount === 'number' && totalCount > 1

  return createPortal(
    <div
      className="modal-backdrop file-preview-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section className="modal-panel file-preview-modal" role="dialog" aria-modal="true" aria-labelledby="file-preview-title">
        <header className="modal-header file-preview-header">
          <div className="file-preview-title-group">
            <h2 id="file-preview-title">{fileName}</h2>
            {fileSize && <span>{fileSize}</span>}
          </div>

          <div className="file-preview-toolbar" aria-label="Điều khiển xem tệp">
            {showPager && (
              <div className="file-preview-nav-group">
                <button
                  type="button"
                  className="secondary-button compact-button file-preview-icon-btn"
                  title="Tệp trước (←)"
                  aria-label="Tệp trước"
                  disabled={!onPrev}
                  onClick={onPrev}
                >
                  <ChevronLeft size={16} aria-hidden="true" />
                </button>
                <span className="file-preview-counter" aria-live="polite">{currentIndex} / {totalCount}</span>
                <button
                  type="button"
                  className="secondary-button compact-button file-preview-icon-btn"
                  title="Tệp tiếp theo (→)"
                  aria-label="Tệp tiếp theo"
                  disabled={!onNext}
                  onClick={onNext}
                >
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              </div>
            )}

            {!isPdf && url && (
              <div className="file-preview-zoom-group">
                <button
                  type="button"
                  className="secondary-button compact-button file-preview-icon-btn"
                  title="Thu nhỏ (-)"
                  aria-label="Thu nhỏ"
                  disabled={zoom <= MIN_ZOOM}
                  onClick={zoomOut}
                >
                  <ZoomOut size={15} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="file-preview-zoom-value"
                  title="Đặt lại kích thước và góc xoay mặc định (0)"
                  aria-label={`Tỷ lệ hiện tại ${zoom}%, bấm để đặt lại 100%`}
                  disabled={zoom === 100 && rotation === 0}
                  onClick={resetView}
                >
                  {zoom}%
                </button>
                <button
                  type="button"
                  className="secondary-button compact-button file-preview-icon-btn"
                  title="Phóng to (+)"
                  aria-label="Phóng to"
                  disabled={zoom >= MAX_ZOOM}
                  onClick={zoomIn}
                >
                  <ZoomIn size={15} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="secondary-button compact-button file-preview-icon-btn"
                  title="Xoay 90° (R)"
                  aria-label="Xoay ảnh 90 độ"
                  onClick={rotateRight}
                >
                  <RotateCw size={14} aria-hidden="true" />
                </button>
              </div>
            )}

            {onDownload && (
              <button
                type="button"
                className="secondary-button compact-button file-preview-action-btn"
                title="Tải xuống tệp"
                onClick={onDownload}
              >
                <Download size={14} aria-hidden="true" />
                <span>Tải xuống</span>
              </button>
            )}

            <button
              type="button"
              className="icon-button file-preview-close-btn"
              title="Đóng (Esc)"
              aria-label="Đóng xem tệp"
              onClick={onClose}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </header>

        <div
          ref={canvasRef}
          className={[
            'file-preview-canvas',
            isPdf ? 'is-pdf' : '',
            canPan ? 'is-pannable' : '',
            isDragging ? 'is-dragging' : '',
          ].filter(Boolean).join(' ')}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        >
          {isLoading ? (
            <div className="file-preview-state">Đang tải nội dung tệp...</div>
          ) : error ? (
            <div className="file-preview-state is-error" role="alert">{error}</div>
          ) : !url ? (
            <div className="file-preview-state">Không có dữ liệu xem trước.</div>
          ) : isPdf ? (
            <iframe
              className="file-preview-frame"
              title={fileName}
              src={`${url}#navpanes=0`}
            />
          ) : stageStyle && imageStyle ? (
            <div className="file-preview-stage" style={stageStyle}>
              <img
                className="file-preview-image"
                src={url}
                alt={fileName}
                draggable={false}
                style={imageStyle}
                onLoad={handleImageLoad}
              />
            </div>
          ) : (
            <img
              className="file-preview-image is-fit"
              src={url}
              alt={fileName}
              draggable={false}
              onLoad={handleImageLoad}
            />
          )}
        </div>
      </section>
    </div>,
    document.body,
  )
}
