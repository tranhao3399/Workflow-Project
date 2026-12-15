import React, { act, createRef } from 'react'
import { createRoot } from 'react-dom/client'
import { DynamicFormRenderer, type DynamicFormRendererHandle } from '../src/components/dynamic-form/DynamicFormRenderer'
import type { FormDefinitionSnapshot } from '../src/types/workflow'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

// Hold the transport open so the real renderer can receive edits before completion.
const uploads: Array<(fail?: boolean) => void> = []
const fileId = '64b64b64b64b64b64b64b640'
let uploadSequence = 0
const metadata = new Map<string, object>()
window.fetch = async (input, options) => {
  const id = String(input).split('/').at(-1)!
  return new Response(JSON.stringify({ data: options?.method === 'DELETE' ? { id } : metadata.get(id) }), { status: 200, headers: { 'Content-Type': 'application/json' } })
}
class DeferredUpload extends EventTarget {
  upload = new EventTarget()
  status = 200
  responseText = JSON.stringify({ data: { id: fileId, originalName: 'proof.pdf', detectedMimeType: 'application/pdf', sizeBytes: 10, status: 'TEMPORARY' } })
  open() {}
  setRequestHeader() {}
  send() {
    const id = uploadSequence++ === 0 ? fileId : (BigInt(`0x${fileId}`) + BigInt(uploadSequence)).toString(16)
    const file = { id, originalName: 'proof.pdf', detectedMimeType: 'application/pdf', sizeBytes: 10, status: 'TEMPORARY' }
    metadata.set(id, file)
    this.responseText = JSON.stringify({ data: file })
    uploads.push((fail) => this.dispatchEvent(new Event(fail ? 'error' : 'load')))
  }
}
Object.assign(window, { XMLHttpRequest: DeferredUpload })

const snapshot: FormDefinitionSnapshot = {
  id: 'form-upload-regression', code: 'UPLOAD_TEST', version: 1, name: 'Upload test', settings: {},
  fields: [
    { key: 'reason', label: 'Lý do', type: 'TEXT', required: true, order: 1 },
    { key: 'proof', label: 'Chứng từ', type: 'FILE', required: false, order: 2, fileConfig: { multiple: false, allowedMimeTypes: ['application/pdf'], maxFileSizeBytes: 1024, maxFiles: 1 } },
  ],
}
const root = createRoot(document.getElementById('root')!)
const renderer = createRef<DynamicFormRendererHandle>()
let lastValues: Record<string, unknown> = {}
const onChange = (values: Record<string, unknown>) => { lastValues = values }
let filesBusy = false
const onFileOperationChange = (busy: boolean) => { filesBusy = busy }
const multipleSnapshot: FormDefinitionSnapshot = {
  ...snapshot,
  fields: snapshot.fields.map((field) => field.type === 'FILE' ? { ...field, fileConfig: { ...field.fileConfig!, multiple: true, maxFiles: 3 } } : field),
}
const twoFileSnapshot: FormDefinitionSnapshot = {
  ...multipleSnapshot,
  fields: [...multipleSnapshot.fields, { ...multipleSnapshot.fields[1], key: 'otherProof', label: 'Chứng từ khác', order: 3 }],
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message)
}

async function render(requestId: string, formSnapshot = snapshot) {
  await act(async () => {
    root.render(<React.StrictMode><DynamicFormRenderer ref={renderer} formSnapshot={formSnapshot} initialValues={{ reason: 'Ban đầu' }} requestId={requestId} mode="edit" allowFileDelete onChange={onChange} onFileOperationChange={onFileOperationChange} /></React.StrictMode>)
  })
}

async function startUpload(fieldKey = 'proof') {
  const input = document.querySelector<HTMLInputElement>(`[data-dynamic-field="${fieldKey}"] input[type="file"]`)!
  const transfer = new DataTransfer()
  transfer.items.add(new File(['proof'], 'proof.pdf', { type: 'application/pdf' }))
  await act(async () => {
    input.files = transfer.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
  })
  assert(uploads.length > 0, 'Upload must be pending before editing another field')
}

async function editReason(reason: string) {
  const input = document.querySelector<HTMLInputElement>('[data-dynamic-field="reason"] input')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, reason)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

async function run() {
  await render('request-1')
  await startUpload()
  assert(filesBusy && renderer.current!.hasPendingFileOperations(), 'Pending upload must be reported immediately to the request page')
  const pendingValidation = renderer.current!.validate({ mode: 'submit', focus: false })
  assert(!pendingValidation.valid && pendingValidation.errors[0]?.code === 'FILE_OPERATION_PENDING', 'Optional attachments must block submit while uploading')
  assert(!renderer.current!.validate({ mode: 'draft', focus: false }).valid, 'Pending uploads must also block saving a draft')
  await editReason('Vừa sửa trong lúc tải tệp')
  assert(lastValues.reason === 'Vừa sửa trong lúc tải tệp', 'Text edit must reach the parent before upload completes')
  await act(async () => { uploads.shift()!() })
  assert(renderer.current!.getValues().reason === 'Vừa sửa trong lúc tải tệp', 'Finishing upload must preserve the latest field edit')
  assert(lastValues.reason === 'Vừa sửa trong lúc tải tệp' && lastValues.proof === fileId, 'Parent must receive both the latest edit and uploaded file')
  assert(!filesBusy && !renderer.current!.hasPendingFileOperations(), 'Upload completion must release the request actions')

  await render('request-2')
  await startUpload()
  await render('request-3')
  assert(!filesBusy && !renderer.current!.hasPendingFileOperations(), 'An old request upload must not block a new request')
  await editReason('Dữ liệu phiếu mới')
  await act(async () => { uploads.shift()!() })
  const newValues = renderer.current!.getValues()
  assert(newValues.reason === 'Dữ liệu phiếu mới' && newValues.proof === undefined, 'An old upload must not update a different request')
  assert(lastValues.reason === 'Dữ liệu phiếu mới' && lastValues.proof === undefined, 'An old upload must not notify the new request parent')

  await render('request-4', multipleSnapshot)
  await startUpload()
  await act(async () => { uploads.shift()!() })
  const deletedId = (renderer.current!.getValues().proof as string[])[0]
  await startUpload()
  const deleteButton = document.querySelector<HTMLButtonElement>('.dynamic-file-actions button.is-danger')!
  await act(async () => { deleteButton.click(); await new Promise((resolve) => setTimeout(resolve, 50)) })
  assert(!(renderer.current!.getValues().proof as string[]).includes(deletedId), 'Deleted attachment must be removed while another upload is pending')
  assert(filesBusy, 'Finishing deletion must not release the pending upload')
  await act(async () => { uploads.shift()!() })
  const afterUpload = renderer.current!.getValues().proof as string[]
  assert(afterUpload.length === 1 && !afterUpload.includes(deletedId), 'Completing upload must not restore a deleted attachment')
  assert(!filesBusy, 'All completed file operations must release request actions')

  await render('request-5', twoFileSnapshot)
  await startUpload()
  await startUpload('otherProof')
  await act(async () => { uploads.shift()!() })
  assert(filesBusy && renderer.current!.hasPendingFileOperations(), 'Completing one upload must not release another field upload')
  await act(async () => { uploads.shift()!() })
  assert(!filesBusy, 'Completing every field upload must release request actions')

  await render('request-6')
  await startUpload()
  await act(async () => { uploads.shift()!(true) })
  assert(!filesBusy && !renderer.current!.hasPendingFileOperations(), 'A failed upload must release the busy state')
  assert(renderer.current!.validate({ mode: 'submit', focus: false }).valid, 'A failed optional upload must not permanently block the form')
  await act(async () => root.unmount())
}

void run().then(() => {
  document.getElementById('result')!.dataset.result = 'passed'
  document.getElementById('result')!.textContent = 'Passed: preserve edits; ignore previous request uploads; block saving during file operations; preserve deletions; concurrent uploads; failed uploads; React StrictMode'
}).catch((error: unknown) => {
  document.getElementById('result')!.dataset.result = 'failed'
  document.getElementById('result')!.textContent = error instanceof Error ? error.stack ?? error.message : String(error)
})
