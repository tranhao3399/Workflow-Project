import { ConfirmDialog } from './ConfirmDialog'

type BuilderDraftDialogProps = {
  kind: 'form' | 'workflow'
  onCancel: () => void
  onConfirm: () => void
  isConfirming: boolean
} & ({ action: 'clone' } | { action: 'delete'; name: string; version: number })

export function BuilderDraftDialog(props: BuilderDraftDialogProps) {
  const entity = props.kind === 'form' ? 'biểu mẫu' : 'quy trình'
  const isDelete = props.action === 'delete'
  const inherited = props.kind === 'form'
    ? 'cấu hình của biểu mẫu hiện tại'
    : 'cấu hình và biểu mẫu liên kết'

  return <ConfirmDialog
    className="builder-draft-dialog"
    showKicker={false}
    title={isDelete ? `Xóa bản nháp ${entity}?` : `Tạo phiên bản ${entity} mới?`}
    description={isDelete
      ? <>Bạn có chắc muốn xóa bản nháp <strong>{props.name} (v{props.version})</strong>?<br />Thao tác này không thể hoàn tác.</>
      : <>Bản nháp mới sẽ kế thừa {inherited}.<br />Phiên bản đang phát hành vẫn được sử dụng.</>}
    confirmLabel={isDelete ? 'Xóa bản nháp' : 'Tạo phiên bản mới'}
    tone={isDelete ? 'danger' : 'primary'}
    onCancel={props.onCancel}
    onConfirm={props.onConfirm}
    isConfirming={props.isConfirming}
    confirmingLabel={isDelete ? 'Đang xóa...' : 'Đang tạo...'}
  />
}
