import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react'
import Modeler from 'bpmn-js/lib/Modeler'
import NavigatedViewer from 'bpmn-js/lib/NavigatedViewer'
import 'bpmn-js/dist/assets/diagram-js.css'
import 'bpmn-js/dist/assets/bpmn-font/css/bpmn.css'
import type { WorkflowAssigneeRule, WorkflowGraphValidationError } from '../../types/workflow'
import {
  normalizeBpmnStepKey,
  selectionKindTitle,
  workflowModdleDescriptor,
  type BpmnFlowOption,
  type BpmnNodePatch,
  type BpmnNodeSelection,
} from './bpmn-workflow'

interface BpmnBusinessObject {
  $type: string
  id: string
  name?: string
  extensionElements?: { values?: BpmnMetadata[] }
}

interface BpmnMetadata extends Record<string, unknown> {
  $type: string
}

interface DiagramBounds {
  x: number
  y: number
  width: number
  height: number
}

interface DiagramElement {
  id: string
  type: string
  x?: number
  y?: number
  width?: number
  height?: number
  waypoints?: Array<{ x: number; y: number }>
  parent?: DiagramElement
  businessObject: BpmnBusinessObject
  di?: { bounds?: DiagramBounds; label?: { bounds?: DiagramBounds } }
  outgoing?: DiagramElement[]
  source?: DiagramElement
  target?: DiagramElement
  label?: DiagramElement
  labelTarget?: DiagramElement
}

interface CanvasService {
  zoom(value: 'fit-viewport' | number): void
  addMarker(element: string | DiagramElement, marker: string): void
  removeMarker(element: string | DiagramElement, marker: string): void
  scrollToElement(element: DiagramElement, padding?: number | Record<string, number>): void
  getRootElement(): DiagramElement
}

interface ElementRegistryService {
  get(id: string): DiagramElement | undefined
  getAll(): DiagramElement[]
  getGraphics(element: DiagramElement | string): SVGElement | undefined
}

interface GraphicsFactoryService {
  update(elementType: 'shape' | 'connection', element: DiagramElement, gfx: SVGElement): void
}

interface SelectionService {
  select(element: DiagramElement | DiagramElement[]): void
}

interface ModelingService {
  updateProperties(element: DiagramElement, properties: Record<string, unknown>): void
  updateModdleProperties(element: DiagramElement, moddleElement: BpmnMetadata, properties: Record<string, unknown>): void
  removeElements(elements: DiagramElement[]): void
}

interface ModdleService {
  create<T>(type: string, properties?: Record<string, unknown>): T
}

interface ElementFactoryService {
  createShape(properties: Record<string, unknown>): DiagramElement
}

interface CreateService {
  start(event: Event, shape: DiagramElement): void
}

interface ConnectService {
  start(event: Event, element: DiagramElement): void
}

interface DirectEditingService {
  activate(element: DiagramElement): void
}

interface CopyPasteDescriptor {
  id?: string
  type?: string
  businessObject?: BpmnBusinessObject
}

interface CopyPasteService {
  duplicate(
    elements: DiagramElement[],
    context?: { element?: DiagramElement; point?: { x: number; y: number } },
  ): DiagramElement[] | undefined
}

interface EventBusService {
  on<T>(event: string, priority: number, listener: (event: T) => unknown): void
  on<T>(event: string, listener: (event: T) => unknown): void
}

interface PaletteEntry {
  group?: string
  className?: string
  html?: string
  title?: string
  separator?: boolean
  action?: { click: (event: Event) => void; dragstart?: (event: Event) => void }
}

interface PaletteService {
  registerProvider(provider: { getPaletteEntries: () => Record<string, PaletteEntry> }): void
}

interface ContextPadService {
  registerProvider(provider: { getContextPadEntries: (element: DiagramElement) => Record<string, PaletteEntry> }): void
}

interface EventWithElements {
  newSelection?: DiagramElement[]
  element?: DiagramElement
}

interface CanCopyElementsEvent {
  elements: DiagramElement[]
}

interface PasteElementsEvent {
  tree?: Record<string, CopyPasteDescriptor[]>
}

interface PasteElementEvent {
  descriptor: CopyPasteDescriptor
}

type BpmnEditor = Modeler | NavigatedViewer

const supportedTypes = new Set([
  'bpmn:Process',
  'bpmn:StartEvent',
  'bpmn:UserTask',
  'bpmn:ServiceTask',
  'bpmn:ExclusiveGateway',
  'bpmn:EndEvent',
  'bpmn:SequenceFlow',
])

const errorMarker = 'workflow-bpmn-error'
const flowLabelMarker = 'workflow-flow-label'

export interface WorkflowGraphCanvasHandle {
  exportXml: () => Promise<string>
  updateSelected: (patch: BpmnNodePatch) => void
  deleteSelected: () => void
}

type ValidationTarget = Pick<WorkflowGraphValidationError, 'elementId' | 'stepKey'>

interface WorkflowGraphCanvasProps {
  xml: string
  editable: boolean
  validationIssues: readonly ValidationTarget[]
  focusedIssue: { issue: ValidationTarget } | null
  onSelectionChange: (selection: BpmnNodeSelection | null) => void
  onChanged: () => void
  onNotice?: (message: string) => void
  onError: (message: string) => void
}

export const WorkflowGraphCanvas = forwardRef<WorkflowGraphCanvasHandle, WorkflowGraphCanvasProps>(function WorkflowGraphCanvas(
  { xml, editable, validationIssues, focusedIssue, onSelectionChange, onChanged, onNotice, onError },
  ref,
) {
  const containerRef = useRef<HTMLDivElement>(null)
  const editorRef = useRef<BpmnEditor | null>(null)
  const selectedIdRef = useRef<string | null>(null)
  const callbacksRef = useRef({ onSelectionChange, onChanged, onNotice, onError })
  const [isLoading, setIsLoading] = useState(true)
  const [readyEditor, setReadyEditor] = useState<BpmnEditor | null>(null)

  useEffect(() => {
    callbacksRef.current = { onSelectionChange, onChanged, onNotice, onError }
  }, [onChanged, onError, onNotice, onSelectionChange])

  useImperativeHandle(ref, () => ({
    exportXml: async () => {
      const editor = editorRef.current
      if (!editor) throw new Error('Trình thiết kế BPMN chưa sẵn sàng.')
      const unsupported = unsupportedElements(editor)
      if (unsupported.length) throw new Error(`Sơ đồ có phần tử chưa được hỗ trợ: ${unsupported.join(', ')}.`)
      syncSingleOutgoingFlows(editor)
      const result = await editor.saveXML({ format: true })
      if (!result.xml) throw new Error('Không thể xuất BPMN XML từ sơ đồ hiện tại.')
      return result.xml
    },
    updateSelected: (patch) => updateSelectedElement(editorRef.current, selectedIdRef.current, patch, callbacksRef.current.onSelectionChange),
    deleteSelected: () => {
      const editor = editorRef.current
      const element = selectedIdRef.current ? editor?.get<ElementRegistryService>('elementRegistry').get(selectedIdRef.current) : undefined
      if (!editor || !element || element.type === 'bpmn:Process') return
      if (element.type === 'bpmn:StartEvent' && countStartEvents(editor.get<ElementRegistryService>('elementRegistry')) <= 1) return
      editor.get<ModelingService>('modeling').removeElements([element])
      selectedIdRef.current = null
      callbacksRef.current.onSelectionChange(null)
    },
  }), [])

  useEffect(() => {
    if (!containerRef.current) return
    let disposed = false
    let importing = true
    const bpmnTextRendererConfig = {
      defaultStyle: {
        fontFamily: 'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
        fontSize: 12,
        fontWeight: 'normal',
        lineHeight: 1.2,
      },
      externalStyle: {
        fontFamily: 'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
        fontSize: 12,
        fontWeight: 'normal',
        lineHeight: 1.2,
      },
    }
    const editor: BpmnEditor = editable
      ? new Modeler({
          container: containerRef.current,
          additionalModules: [restrictedModelingModule],
          moddleExtensions: { wf: workflowModdleDescriptor },
          textRenderer: bpmnTextRendererConfig,
        })
      : new NavigatedViewer({
          container: containerRef.current,
          moddleExtensions: { wf: workflowModdleDescriptor },
          textRenderer: bpmnTextRendererConfig,
        })
    editorRef.current = editor
    selectedIdRef.current = null
    setIsLoading(true)

    const select = (element?: DiagramElement) => {
      const target = element?.labelTarget ?? element
      if (!target || target.type === 'bpmn:Process') {
        selectedIdRef.current = null
        callbacksRef.current.onSelectionChange(null)
        return
      }
      selectedIdRef.current = target.id
      callbacksRef.current.onSelectionChange(readSelection(target))
    }

    editor.on<EventWithElements>('shape.added', (event) => {
      const element = event.element
      if (!element) return
      if (element.type === 'label') {
        editor.get<CanvasService>('canvas').addMarker(element, flowLabelMarker)
        return
      }
      if (!importing && editable) {
        ensureUniqueStepMetadata(element, editor.get<ModdleService>('moddle'), editor.get<ElementRegistryService>('elementRegistry'))
      }
    })

    editor.on<EventWithElements>('selection.changed', (event) => select(event.newSelection?.[0]))
    if (editable) {
      const eventBus = editor.get<EventBusService>('eventBus')
      const pastedFlowEntries: Array<{ oldId: string; flowBo: BpmnBusinessObject }> = []
      const pastedNodeBos = new Set<BpmnBusinessObject>()

      eventBus.on<CanCopyElementsEvent>('copyPaste.canCopyElements', (event) => {
        const starts = event.elements.filter((item) => item.type === 'bpmn:StartEvent')
        if (!starts.length) return
        const startIds = new Set(starts.map((item) => item.id))
        const remaining = event.elements.filter((item) => {
          if (item.type === 'bpmn:StartEvent') return false
          if (item.type === 'bpmn:SequenceFlow' && (startIds.has(item.source?.id ?? '') || startIds.has(item.target?.id ?? ''))) {
            return false
          }
          return true
        })
        if (!remaining.length) {
          callbacksRef.current.onNotice?.('Mỗi quy trình chỉ có duy nhất một điểm Bắt đầu.')
          return false
        }
        return remaining
      })

      eventBus.on<PasteElementsEvent>('copyPaste.pasteElements', 1500, (event) => {
        if (treeContainsStartEvent(event.tree) && countStartEvents(editor.get<ElementRegistryService>('elementRegistry')) >= 1) {
          callbacksRef.current.onNotice?.('Mỗi quy trình chỉ có duy nhất một điểm Bắt đầu.')
          return false
        }
        pastedFlowEntries.length = 0
        pastedNodeBos.clear()
      })

      eventBus.on<PasteElementEvent>('copyPaste.pasteElement', 500, (event) => {
        const { descriptor } = event
        const bo = descriptor.businessObject
        if (!bo) return
        if (bo.$type === 'bpmn:SequenceFlow' && descriptor.id) {
          pastedFlowEntries.push({ oldId: descriptor.id, flowBo: bo })
          return
        }
        if (metadataFor(bo)) {
          pastedNodeBos.add(bo)
        }
      })

      eventBus.on('create.cleanup', () => {
        pastedFlowEntries.length = 0
        pastedNodeBos.clear()
      })

      editor.on('commandStack.changed', () => {
        if (!importing) {
          finalizePastedNodes(editor, pastedFlowEntries, pastedNodeBos)
          syncSingleOutgoingFlows(editor)
          repositionCollidingGatewayLabels(editor)
          elevateLabelsAboveConnections(containerRef.current)
          callbacksRef.current.onChanged()
        }
        const selected = selectedIdRef.current
          ? editor.get<ElementRegistryService>('elementRegistry').get(selectedIdRef.current)
          : undefined
        if (selected) callbacksRef.current.onSelectionChange(readSelection(selected))
      })
    } else {
      editor.on<EventWithElements>('element.click', (event) => select(event.element))
    }

    void editor.importXML(stripExclusiveGatewayDefault(xml)).then(() => {
      if (disposed) return
      const unsupported = unsupportedElements(editor)
      if (unsupported.length) callbacksRef.current.onError(`Sơ đồ chứa phần tử backend không hỗ trợ: ${unsupported.join(', ')}.`)
      repositionCollidingGatewayLabels(editor)
      elevateLabelsAboveConnections(containerRef.current)
      editor.get<CanvasService>('canvas').zoom('fit-viewport')
      importing = false
      setReadyEditor(editor)
      setIsLoading(false)
    }).catch((error: unknown) => {
      if (disposed) return
      importing = false
      setIsLoading(false)
      callbacksRef.current.onError(error instanceof Error ? error.message : 'Không thể mở BPMN XML.')
    })

    return () => {
      disposed = true
      editor.destroy()
      if (editorRef.current === editor) editorRef.current = null
    }
  }, [editable, xml])

  useEffect(() => {
    if (!readyEditor || readyEditor !== editorRef.current) return
    const registry = readyEditor.get<ElementRegistryService>('elementRegistry')
    const canvas = readyEditor.get<CanvasService>('canvas')
    const elements = new Set(validationIssues.flatMap((issue) => {
      const element = validationElement(registry, issue)
      return element ? [element] : []
    }))
    for (const element of elements) canvas.addMarker(element, errorMarker)
    return () => {
      if (readyEditor !== editorRef.current) return
      for (const element of elements) {
        if (registry.get(element.id)) canvas.removeMarker(element, errorMarker)
      }
    }
  }, [readyEditor, validationIssues])

  useEffect(() => {
    if (!focusedIssue || !readyEditor || readyEditor !== editorRef.current) return
    const element = validationElement(readyEditor.get<ElementRegistryService>('elementRegistry'), focusedIssue.issue)
    if (!element) return
    readyEditor.get<CanvasService>('canvas').scrollToElement(element, 40)
    readyEditor.get<SelectionService>('selection').select(element)
    containerRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [focusedIssue, readyEditor])

  return <div className="workflow-bpmn-shell">
    {isLoading && <div className="workflow-bpmn-loading">Đang mở sơ đồ BPMN...</div>}
    <div ref={containerRef} className={`workflow-bpmn-canvas${editable ? '' : ' is-readonly'}`} aria-label={editable ? 'Trình thiết kế quy trình BPMN' : 'Sơ đồ quy trình BPMN'} />
  </div>
})

class RestrictedPaletteProvider {
  static $inject = ['palette', 'create', 'elementFactory', 'moddle', 'elementRegistry']
  private readonly create: CreateService
  private readonly elementFactory: ElementFactoryService
  private readonly moddle: ModdleService
  private readonly registry: ElementRegistryService

  constructor(
    palette: PaletteService,
    create: CreateService,
    elementFactory: ElementFactoryService,
    moddle: ModdleService,
    registry: ElementRegistryService,
  ) {
    this.create = create
    this.elementFactory = elementFactory
    this.moddle = moddle
    this.registry = registry
    palette.registerProvider(this)
  }

  getPaletteEntries(): Record<string, PaletteEntry> {
    const createEntry = (type: string, className: string, title: string) => {
      const start = (event: Event) => {
        const defaultTaskSize = type === 'bpmn:UserTask' || type === 'bpmn:ServiceTask'
          ? { width: 120, height: 80 }
          : {}
        const shape = this.elementFactory.createShape({ type, ...defaultTaskSize })
        initializeBusinessObject(shape.businessObject, type, this.moddle, this.registry)
        this.create.start(event, shape)
      }
      return { group: 'workflow', className, title, action: { click: start, dragstart: start } }
    }
    return {
      'create.start-event': createEntry('bpmn:StartEvent', 'bpmn-icon-start-event-none', 'Bắt đầu'),
      'create.user-task': createEntry('bpmn:UserTask', 'bpmn-icon-user-task', 'Bước phê duyệt'),
      'create.service-task': createEntry('bpmn:ServiceTask', 'bpmn-icon-service', 'Hành động tự động'),
      'create.exclusive-gateway': createEntry('bpmn:ExclusiveGateway', 'bpmn-icon-gateway-xor', 'Rẽ nhánh điều kiện'),
      'create.end-event': createEntry('bpmn:EndEvent', 'bpmn-icon-end-event-none', 'Kết thúc'),
    }
  }
}

class RestrictedContextPadProvider {
  static $inject = ['contextPad', 'connect', 'modeling', 'elementRegistry', 'copyPaste', 'selection', 'canvas', 'directEditing']
  private readonly connect: ConnectService
  private readonly modeling: ModelingService
  private readonly registry: ElementRegistryService
  private readonly copyPaste: CopyPasteService
  private readonly selection: SelectionService
  private readonly canvas: CanvasService
  private readonly directEditing: DirectEditingService

  constructor(
    contextPad: ContextPadService,
    connect: ConnectService,
    modeling: ModelingService,
    registry: ElementRegistryService,
    copyPaste: CopyPasteService,
    selection: SelectionService,
    canvas: CanvasService,
    directEditing: DirectEditingService,
  ) {
    this.connect = connect
    this.modeling = modeling
    this.registry = registry
    this.copyPaste = copyPaste
    this.selection = selection
    this.canvas = canvas
    this.directEditing = directEditing
    contextPad.registerProvider(this)
  }

  getContextPadEntries(element: DiagramElement): Record<string, PaletteEntry> {
    if (element.type === 'label') return {}
    const entries: Record<string, PaletteEntry> = {}
    if (element.type === 'bpmn:SequenceFlow') {
      entries.editLabel = {
        group: 'edit',
        className: 'workflow-context-edit-entry',
        html: '<div class="entry" draggable="false"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg></div>',
        title: 'Đặt hoặc sửa tên đường nối',
        action: { click: () => this.directEditing.activate(element) },
      }
    }
    if (element.type !== 'bpmn:StartEvent' || countStartEvents(this.registry) > 1) {
      entries.delete = {
        group: 'edit',
        className: 'bpmn-icon-trash',
        title: 'Xóa phần tử',
        action: { click: () => this.modeling.removeElements([element]) },
      }
    }
    if (element.type !== 'bpmn:StartEvent' && element.type !== 'bpmn:SequenceFlow') {
      entries.duplicate = {
        group: 'edit',
        className: 'workflow-context-copy-entry',
        html: '<div class="entry" draggable="false"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></svg></div>',
        title: 'Nhân bản phần tử',
        action: {
          click: () => {
            const targetParent = element.parent ?? this.canvas.getRootElement()
            const point = {
              x: (element.x ?? 0) + (element.width ?? 0) / 2 + 40,
              y: (element.y ?? 0) + (element.height ?? 0) / 2 + 40,
            }
            const created = this.copyPaste.duplicate([element], { element: targetParent, point })
            const target = created?.find((item) => item.type !== 'label') ?? created?.[0]
            if (target) this.selection.select(target)
          },
        },
      }
    }
    if (element.type !== 'bpmn:EndEvent' && element.type !== 'bpmn:SequenceFlow') {
      entries.connect = {
        group: 'connect',
        className: 'bpmn-icon-connection-multi',
        title: 'Tạo đường nối',
        action: { click: (event) => this.connect.start(event, element), dragstart: (event) => this.connect.start(event, element) },
      }
    }
    return entries
  }
}

const restrictedModelingModule = {
  paletteProvider: ['type', RestrictedPaletteProvider],
  contextPadProvider: ['type', RestrictedContextPadProvider],
}

function stepKeyPrefixForType(type: string): string | null {
  if (type === 'bpmn:UserTask') return 'APPROVAL'
  if (type === 'bpmn:ServiceTask') return 'ACTION'
  if (type === 'bpmn:ExclusiveGateway') return 'CONDITION'
  if (type === 'bpmn:EndEvent') return 'END'
  return null
}

function initializeBusinessObject(businessObject: BpmnBusinessObject, type: string, moddle: ModdleService, registry: ElementRegistryService) {
  if (type === 'bpmn:StartEvent') {
    businessObject.name = 'Bắt đầu'
    return
  }
  const prefix = stepKeyPrefixForType(type) ?? 'END'
  const stepKey = nextStepKey(prefix, registry)
  businessObject.name = type === 'bpmn:UserTask'
    ? 'Bước phê duyệt'
    : type === 'bpmn:ServiceTask'
      ? 'Gửi thông báo tự động'
      : type === 'bpmn:ExclusiveGateway'
        ? 'Điều kiện'
        : 'Kết thúc'
  const metadata = type === 'bpmn:UserTask'
    ? moddle.create<BpmnMetadata>('wf:Approval', {
        stepKey,
        approvalMode: 'ANY',
        allowReassign: true,
        allowRevision: true,
        assigneeRuleType: 'REQUESTER_DIRECT_MANAGER',
        includeInactive: false,
        nextFlow: '',
      })
    : type === 'bpmn:ServiceTask'
      ? moddle.create<BpmnMetadata>('wf:Action', {
          stepKey,
          actionType: 'SEND_NOTIFICATION',
          fieldKey: '',
          assigneeRuleType: 'REQUESTER_DIRECT_MANAGER',
          includeInactive: false,
          notificationTitle: '',
          notificationMessage: '',
          nextFlow: '',
        })
      : type === 'bpmn:ExclusiveGateway'
        ? moddle.create<BpmnMetadata>('wf:Condition', {
            stepKey,
            source: 'FORM_FIELD',
            fieldKey: '',
            operator: 'EQUALS',
            valueJson: '""',
            trueFlow: '',
            falseFlow: '',
          })
        : moddle.create<BpmnMetadata>('wf:End', { stepKey, endResult: 'APPROVED' })
  businessObject.extensionElements = moddle.create('bpmn:ExtensionElements', { values: [metadata] })
}

function collectUsedStepKeys(registry: ElementRegistryService, excludeElementId?: string): Set<string> {
  const used = new Set<string>()
  for (const element of registry.getAll()) {
    if (excludeElementId && element.id === excludeElementId) continue
    const key = textAttribute(metadataFor(element.businessObject), 'stepKey').trim().toUpperCase()
    if (key) used.add(key)
  }
  return used
}

function nextStepKey(prefix: string, registry: ElementRegistryService, excludeElementId?: string): string {
  const used = collectUsedStepKeys(registry, excludeElementId)
  const pattern = new RegExp(`^${prefix}_(\\d+)$`)
  let maxNumber = 0
  for (const key of used) {
    const match = pattern.exec(key)
    if (match) {
      const value = Number.parseInt(match[1], 10)
      if (Number.isFinite(value) && value > maxNumber) maxNumber = value
    }
  }
  let candidate = maxNumber + 1
  while (used.has(`${prefix}_${candidate}`)) candidate += 1
  return `${prefix}_${candidate}`
}

function incrementStepKey(existingKey: string, registry: ElementRegistryService, excludeElementId?: string): string {
  const used = collectUsedStepKeys(registry, excludeElementId)
  const normalized = existingKey.trim().toUpperCase()
  const numbered = normalized.match(/^(.+?)_(\d+)$/)
  const base = numbered ? numbered[1] : normalized
  let index = numbered ? Number(numbered[2]) + 1 : 2
  while (used.has(`${base}_${index}`)) index += 1
  return `${base}_${index}`
}

function ensureUniqueStepMetadata(element: DiagramElement, moddle: ModdleService, registry: ElementRegistryService): void {
  const prefix = stepKeyPrefixForType(element.type)
  if (!prefix) return
  const metadata = metadataFor(element.businessObject)
  if (!metadata) {
    initializeBusinessObject(element.businessObject, element.type, moddle, registry)
    return
  }
  const currentKey = textAttribute(metadata, 'stepKey').trim().toUpperCase()
  if (!currentKey) {
    metadata.stepKey = nextStepKey(prefix, registry, element.id)
    return
  }
  const used = collectUsedStepKeys(registry, element.id)
  if (used.has(currentKey)) {
    metadata.stepKey = incrementStepKey(currentKey, registry, element.id)
  }
}

function countStartEvents(registry: ElementRegistryService): number {
  return registry.getAll().filter((item) => item.type === 'bpmn:StartEvent').length
}

function treeContainsStartEvent(tree?: Record<string, CopyPasteDescriptor[]>): boolean {
  if (!tree) return false
  return Object.values(tree).some((branch) =>
    Array.isArray(branch) && branch.some((descriptor) => descriptor.type === 'bpmn:StartEvent' || descriptor.businessObject?.$type === 'bpmn:StartEvent'),
  )
}

function finalizePastedNodes(
  editor: BpmnEditor,
  pastedFlowEntries: Array<{ oldId: string; flowBo: BpmnBusinessObject }>,
  pastedNodeBos: Set<BpmnBusinessObject>,
): void {
  if (!pastedNodeBos.size) return
  const registry = editor.get<ElementRegistryService>('elementRegistry')
  const pastedElements = registry.getAll().filter((element) => pastedNodeBos.has(element.businessObject))
  if (!pastedElements.length) return

  const flowIdMap = new Map<string, string>()
  for (const entry of pastedFlowEntries) {
    if (entry.flowBo.id && entry.flowBo.id !== entry.oldId) {
      flowIdMap.set(entry.oldId, entry.flowBo.id)
    }
  }
  const remapFlow = (oldId: string): string => (oldId ? (flowIdMap.get(oldId) ?? '') : '')

  for (const element of pastedElements) {
    const metadata = metadataFor(element.businessObject)
    if (!metadata) continue
    if (element.type === 'bpmn:UserTask') {
      metadata.nextFlow = remapFlow(textAttribute(metadata, 'nextFlow'))
      const remappedRev = remapFlow(textAttribute(metadata, 'revisionFlow'))
      metadata.revisionFlow = remappedRev || undefined
      if (textAttribute(metadata, 'approveFlow')) metadata.approveFlow = remapFlow(textAttribute(metadata, 'approveFlow'))
      if (textAttribute(metadata, 'rejectFlow')) metadata.rejectFlow = remapFlow(textAttribute(metadata, 'rejectFlow'))
    } else if (element.type === 'bpmn:ServiceTask') {
      metadata.nextFlow = remapFlow(textAttribute(metadata, 'nextFlow'))
    } else if (element.type === 'bpmn:ExclusiveGateway') {
      metadata.trueFlow = remapFlow(textAttribute(metadata, 'trueFlow'))
      metadata.falseFlow = remapFlow(textAttribute(metadata, 'falseFlow'))
    }
  }

  pastedFlowEntries.length = 0
  pastedNodeBos.clear()
}

function syncSingleOutgoingFlows(editor: BpmnEditor): void {
  const registry = editor.get<ElementRegistryService>('elementRegistry')
  for (const element of registry.getAll()) {
    const metadata = metadataFor(element.businessObject)
    if (!metadata) continue
    const outgoing = (element.outgoing ?? []).filter((flow) => flow.type === 'bpmn:SequenceFlow')
    const validIds = new Set(outgoing.map((flow) => flow.id))

    if (element.type === 'bpmn:ExclusiveGateway') {
      const currentTrue = textAttribute(metadata, 'trueFlow')
      const currentFalse = textAttribute(metadata, 'falseFlow')
      if (currentTrue && !validIds.has(currentTrue)) metadata.trueFlow = ''
      if (currentFalse && !validIds.has(currentFalse)) metadata.falseFlow = ''
      continue
    }

    if (element.type !== 'bpmn:UserTask' && element.type !== 'bpmn:ServiceTask') continue
    const usesLegacyBranching =
      element.type === 'bpmn:UserTask' &&
      Boolean(textAttribute(metadata, 'approveFlow') || textAttribute(metadata, 'rejectFlow')) &&
      !textAttribute(metadata, 'nextFlow')
    if (usesLegacyBranching) continue

    const currentNext = textAttribute(metadata, 'nextFlow')
    const currentRevision = textAttribute(metadata, 'revisionFlow')

    if (outgoing.length === 1) {
      const onlyId = outgoing[0].id
      if (currentNext !== onlyId) metadata.nextFlow = onlyId
      if (currentRevision === onlyId) metadata.revisionFlow = undefined
    } else {
      if (currentNext && !validIds.has(currentNext)) metadata.nextFlow = ''
      if (currentRevision && !validIds.has(currentRevision)) metadata.revisionFlow = undefined
    }
  }
}

function stripExclusiveGatewayDefault(xml: string): string {
  return xml.replace(/(<bpmn:exclusiveGateway\b[^>]*?)\s+default="[^"]*"/g, '$1')
}

interface Segment2D {
  x1: number
  y1: number
  x2: number
  y2: number
}

function segmentIntersectsRect(segment: Segment2D, rect: DiagramBounds, pad = 4): boolean {
  const left = rect.x - pad
  const right = rect.x + rect.width + pad
  const top = rect.y - pad
  const bottom = rect.y + rect.height + pad
  const minX = Math.min(segment.x1, segment.x2)
  const maxX = Math.max(segment.x1, segment.x2)
  const minY = Math.min(segment.y1, segment.y2)
  const maxY = Math.max(segment.y1, segment.y2)
  if (maxX < left || minX > right || maxY < top || minY > bottom) return false
  if (Math.abs(segment.x1 - segment.x2) < 0.5) {
    return segment.x1 >= left && segment.x1 <= right && maxY >= top && minY <= bottom
  }
  if (Math.abs(segment.y1 - segment.y2) < 0.5) {
    return segment.y1 >= top && segment.y1 <= bottom && maxX >= left && minX <= right
  }
  const steps = 8
  for (let index = 0; index <= steps; index += 1) {
    const ratio = index / steps
    const px = segment.x1 + (segment.x2 - segment.x1) * ratio
    const py = segment.y1 + (segment.y2 - segment.y1) * ratio
    if (px >= left && px <= right && py >= top && py <= bottom) return true
  }
  return false
}

function repositionCollidingGatewayLabels(editor: BpmnEditor): void {
  const registry = editor.get<ElementRegistryService>('elementRegistry')
  const graphicsFactory = editor.get<GraphicsFactoryService>('graphicsFactory')
  const allElements = registry.getAll()
  const segments: Segment2D[] = []
  const nodeBoxes: DiagramBounds[] = []

  for (const item of allElements) {
    if (item.type === 'bpmn:SequenceFlow' && Array.isArray(item.waypoints)) {
      for (let i = 0; i < item.waypoints.length - 1; i += 1) {
        segments.push({
          x1: item.waypoints[i].x,
          y1: item.waypoints[i].y,
          x2: item.waypoints[i + 1].x,
          y2: item.waypoints[i + 1].y,
        })
      }
    } else if (
      item.type !== 'label'
      && item.type !== 'bpmn:Process'
      && typeof item.x === 'number'
      && typeof item.y === 'number'
      && typeof item.width === 'number'
      && typeof item.height === 'number'
    ) {
      nodeBoxes.push({ x: item.x, y: item.y, width: item.width, height: item.height })
    }
  }

  const countCollisions = (rect: DiagramBounds, gatewayRect: DiagramBounds): number => {
    let hits = 0
    for (const seg of segments) {
      if (segmentIntersectsRect(seg, rect, 4)) hits += 1
    }
    for (const box of nodeBoxes) {
      if (box.x === gatewayRect.x && box.y === gatewayRect.y) continue
      const overlaps =
        rect.x < box.x + box.width + 4
        && rect.x + rect.width + 4 > box.x
        && rect.y < box.y + box.height + 4
        && rect.y + rect.height + 4 > box.y
      if (overlaps) hits += 2
    }
    return hits
  }

  for (const element of allElements) {
    if (element.type !== 'bpmn:ExclusiveGateway') continue
    if (!element.businessObject.name?.trim()) continue
    const label = element.label ?? registry.get(`${element.id}_label`)
    if (
      !label
      || typeof element.x !== 'number'
      || typeof element.y !== 'number'
      || typeof element.width !== 'number'
      || typeof element.height !== 'number'
      || typeof label.x !== 'number'
      || typeof label.y !== 'number'
      || typeof label.width !== 'number'
      || typeof label.height !== 'number'
    ) {
      continue
    }

    const gatewayRect: DiagramBounds = {
      x: element.x,
      y: element.y,
      width: element.width,
      height: element.height,
    }
    const currentRect: DiagramBounds = {
      x: label.x,
      y: label.y,
      width: label.width,
      height: label.height,
    }
    if (countCollisions(currentRect, gatewayRect) === 0) continue

    const gx = element.x
    const gy = element.y
    const gw = element.width
    const gh = element.height
    const lw = label.width
    const lh = label.height
    const candidates: Array<{ x: number; y: number }> = [
      { x: Math.round(gx + gw + 10), y: Math.round(gy + (gh - lh) / 2) },
      { x: Math.round(gx + (gw - lw) / 2), y: Math.round(gy - lh - 10) },
      { x: Math.round(gx + (gw - lw) / 2), y: Math.round(gy + gh + 10) },
      { x: Math.round(gx + gw + 6), y: Math.round(gy + gh - 2) },
      { x: Math.round(gx + gw + 6), y: Math.round(gy - lh + 2) },
      { x: Math.round(gx - lw - 10), y: Math.round(gy + (gh - lh) / 2) },
    ]

    let best = candidates[0]
    let bestHits = Number.POSITIVE_INFINITY
    for (const candidate of candidates) {
      const hits = countCollisions({ x: candidate.x, y: candidate.y, width: lw, height: lh }, gatewayRect)
      if (hits < bestHits) {
        bestHits = hits
        best = candidate
        if (hits === 0) break
      }
    }

    label.x = best.x
    label.y = best.y
    if (label.di?.bounds) {
      label.di.bounds.x = best.x
      label.di.bounds.y = best.y
    }
    if (element.di?.label?.bounds) {
      element.di.label.bounds.x = best.x
      element.di.label.bounds.y = best.y
    }
    const gfx = registry.getGraphics(label)
    if (gfx) graphicsFactory.update('shape', label, gfx)
  }
}

function elevateLabelsAboveConnections(container: HTMLElement | null): void {
  if (!container) return
  const layerBase = container.querySelector('svg g.layer-base')
  if (!layerBase) return
  const labels = layerBase.querySelectorAll(':scope > g.djs-label, :scope > g.workflow-flow-label')
  for (const labelNode of labels) {
    layerBase.appendChild(labelNode)
  }
}

function unsupportedElements(editor: BpmnEditor): string[] {
  return editor.get<ElementRegistryService>('elementRegistry').getAll()
    .filter((element) => element.type !== 'label' && !supportedTypes.has(element.type))
    .map((element) => `${element.type} (${element.id})`)
}

function validationElement(registry: ElementRegistryService, { elementId, stepKey }: ValidationTarget): DiagramElement | undefined {
  if (elementId) {
    const element = registry.get(elementId)
    const target = element?.labelTarget ?? element
    return target?.parent ? target : undefined
  }
  const normalizedKey = normalizeBpmnStepKey(stepKey)
  if (!normalizedKey) return undefined
  return registry.getAll().find((element) =>
    element.parent && selectionKind(element.type) &&
    normalizeBpmnStepKey(textAttribute(metadataFor(element.businessObject), 'stepKey')) === normalizedKey,
  )
}

function updateSelectedElement(editor: BpmnEditor | null, selectedId: string | null, patch: BpmnNodePatch, onSelectionChange: (selection: BpmnNodeSelection | null) => void) {
  if (!editor || !selectedId || !(editor instanceof Modeler)) return
  const registry = editor.get<ElementRegistryService>('elementRegistry')
  const element = registry.get(selectedId)
  if (!element) return
  const modeling = editor.get<ModelingService>('modeling')
  if (patch.name !== undefined) {
    modeling.updateProperties(element, {
      name: element.type === 'bpmn:SequenceFlow' ? (patch.name || undefined) : patch.name,
    })
  }
  const metadata = metadataFor(element.businessObject)
  if (metadata) {
    const attributes: Record<string, unknown> = {}
    if (patch.stepKey !== undefined) attributes.stepKey = patch.stepKey.toUpperCase()
    if (patch.approvalMode !== undefined) attributes.approvalMode = patch.approvalMode
    if (patch.allowReassign !== undefined) attributes.allowReassign = patch.allowReassign
    if (patch.allowRevision !== undefined) attributes.allowRevision = patch.allowRevision
    if ('dueInHours' in patch) {
      attributes.dueInHours = typeof patch.dueInHours === 'number' && Number.isInteger(patch.dueInHours) && patch.dueInHours >= 1
        ? String(patch.dueInHours)
        : undefined
    }
    if (patch.approveFlow !== undefined) attributes.approveFlow = patch.approveFlow
    if (patch.rejectFlow !== undefined) attributes.rejectFlow = patch.rejectFlow
    if (patch.revisionFlow !== undefined) {
      attributes.revisionFlow = patch.revisionFlow || undefined
      if (patch.revisionFlow) {
        const flowElement = registry.get(patch.revisionFlow)
        if (flowElement && flowElement.type === 'bpmn:SequenceFlow' && !flowElement.businessObject.name?.trim()) {
          modeling.updateProperties(flowElement, { name: 'Gửi lại' })
        }
      }
    }
    if (patch.conditionSource !== undefined) attributes.source = patch.conditionSource
    if (patch.conditionFieldKey !== undefined) attributes.fieldKey = patch.conditionFieldKey
    if (patch.conditionOperator !== undefined) attributes.operator = patch.conditionOperator
    if (patch.conditionValue !== undefined) attributes.valueJson = JSON.stringify(patch.conditionValue)
    if (patch.trueFlow !== undefined) attributes.trueFlow = patch.trueFlow
    if (patch.falseFlow !== undefined) attributes.falseFlow = patch.falseFlow
    if (patch.actionType !== undefined) attributes.actionType = patch.actionType
    if (patch.actionFieldKey !== undefined) attributes.fieldKey = patch.actionFieldKey || undefined
    if (patch.actionAssigneeRule !== undefined) Object.assign(attributes, assigneeAttributes(patch.actionAssigneeRule))
    if (patch.actionNotificationTitle !== undefined) attributes.notificationTitle = patch.actionNotificationTitle || undefined
    if (patch.actionNotificationMessage !== undefined) attributes.notificationMessage = patch.actionNotificationMessage || undefined
    if (patch.nextFlow !== undefined) attributes.nextFlow = patch.nextFlow
    if (patch.endResult !== undefined) attributes.endResult = patch.endResult
    if (patch.assigneeRule !== undefined) Object.assign(attributes, assigneeAttributes(patch.assigneeRule))
    if (Object.keys(attributes).length) modeling.updateModdleProperties(element, metadata, attributes)
  }
  window.requestAnimationFrame(() => onSelectionChange(readSelection(element)))
}

function assigneeAttributes(rule: WorkflowAssigneeRule): Record<string, unknown> {
  return {
    assigneeRuleType: rule.type,
    roleIds: rule.roleIds?.length ? rule.roleIds.join(',') : undefined,
    positionIds: rule.positionIds?.length ? rule.positionIds.join(',') : undefined,
    userIds: rule.userIds?.length ? rule.userIds.join(',') : undefined,
    departmentId: rule.departmentId || undefined,
    includeInactive: false,
  }
}

function buildOutgoingFlowOptions(element: DiagramElement): BpmnFlowOption[] {
  const sequenceFlows = (element.outgoing ?? []).filter((flow) => flow.type === 'bpmn:SequenceFlow')
  const entries = sequenceFlows.map((flow) => {
    const flowName = flow.businessObject.name?.trim()
    const targetKind = flow.target ? selectionKind(flow.target.type) : null
    const targetName = flow.target?.businessObject.name?.trim() || (targetKind ? selectionKindTitle(targetKind) : 'Chưa có đích')
    return {
      id: flow.id,
      targetId: flow.target?.id ?? '',
      targetKind,
      flowName,
      baseLabel: targetName,
    }
  })
  const counts = new Map<string, number>()
  for (const entry of entries) {
    counts.set(entry.baseLabel, (counts.get(entry.baseLabel) ?? 0) + 1)
  }
  const seen = new Map<string, number>()
  return entries.map((entry) => {
    const total = counts.get(entry.baseLabel) ?? 1
    if (total <= 1) {
      return {
        id: entry.id,
        label: entry.baseLabel,
        targetId: entry.targetId,
        targetKind: entry.targetKind,
      }
    }
    const index = (seen.get(entry.baseLabel) ?? 0) + 1
    seen.set(entry.baseLabel, index)
    return {
      id: entry.id,
      label: entry.flowName ? `${entry.baseLabel} (${entry.flowName})` : `${entry.baseLabel} (#${index})`,
      targetId: entry.targetId,
      targetKind: entry.targetKind,
    }
  })
}

function readSelection(element: DiagramElement): BpmnNodeSelection | null {
  const kind = selectionKind(element.type)
  if (!kind) return null
  const businessObject = element.businessObject
  const metadata = metadataFor(businessObject)
  const outgoingFlows = buildOutgoingFlowOptions(element)
  return {
    elementId: element.id,
    kind,
    name: businessObject.name ?? '',
    stepKey: textAttribute(metadata, 'stepKey'),
    outgoingFlows,
    approvalMode: oneOf(textAttribute(metadata, 'approvalMode'), ['ANY', 'ALL', 'MAJORITY'], 'ANY'),
    allowReassign: booleanAttributeWithDefault(metadata, 'allowReassign', true),
    allowRevision: booleanAttributeWithDefault(metadata, 'allowRevision', true),
    assigneeRule: {
      type: oneOf(textAttribute(metadata, 'assigneeRuleType'), [
        'REQUESTER_DIRECT_MANAGER',
        'REQUESTER_WORK_UNIT_MANAGER',
        'REQUESTER_FUNCTIONAL_DEPARTMENT_MANAGER',
        'REQUESTER_PARENT_WORK_UNIT_MANAGER',
        'REQUESTER_DEPARTMENT_MANAGER',
        'REQUESTER_PARENT_DEPARTMENT_MANAGER',
        'COMPANY_MANAGER',
        'ROLE',
        'ROLE_IN_REQUESTER_DEPARTMENT',
        'POSITION',
        'POSITION_IN_REQUESTER_DEPARTMENT',
        'SPECIFIC_USER',
      ], 'REQUESTER_DIRECT_MANAGER'),
      roleIds: listAttribute(metadata, 'roleIds'),
      positionIds: listAttribute(metadata, 'positionIds'),
      userIds: listAttribute(metadata, 'userIds'),
      departmentId: textAttribute(metadata, 'departmentId') || undefined,
      includeInactive: false,
    },
    dueInHours: positiveNumberAttribute(metadata, 'dueInHours'),
    approveFlow: textAttribute(metadata, 'approveFlow'),
    rejectFlow: textAttribute(metadata, 'rejectFlow'),
    revisionFlow: textAttribute(metadata, 'revisionFlow'),
    conditionSource: oneOf(textAttribute(metadata, 'source'), ['FORM_FIELD', 'REQUESTER_ATTRIBUTE', 'APPROVAL_OUTCOME'], 'FORM_FIELD'),
    conditionFieldKey: textAttribute(metadata, 'fieldKey'),
    conditionOperator: oneOf(
      textAttribute(metadata, 'operator'),
      ['EQUALS', 'NOT_EQUALS', 'IN', 'GREATER_THAN', 'GREATER_THAN_OR_EQUALS', 'LESS_THAN', 'LESS_THAN_OR_EQUALS'],
      'EQUALS',
    ),
    conditionValue: jsonAttribute(metadata, 'valueJson'),
    trueFlow: textAttribute(metadata, 'trueFlow'),
    falseFlow: textAttribute(metadata, 'falseFlow'),
    actionType: oneOf(textAttribute(metadata, 'actionType'), ['BALANCE_DEDUCT', 'SEND_NOTIFICATION'], 'SEND_NOTIFICATION'),
    actionFieldKey: textAttribute(metadata, 'fieldKey'),
    actionAssigneeRule: {
      type: oneOf(textAttribute(metadata, 'assigneeRuleType'), [
        'REQUESTER_DIRECT_MANAGER',
        'REQUESTER_WORK_UNIT_MANAGER',
        'REQUESTER_FUNCTIONAL_DEPARTMENT_MANAGER',
        'REQUESTER_PARENT_WORK_UNIT_MANAGER',
        'REQUESTER_DEPARTMENT_MANAGER',
        'REQUESTER_PARENT_DEPARTMENT_MANAGER',
        'COMPANY_MANAGER',
        'ROLE',
        'ROLE_IN_REQUESTER_DEPARTMENT',
        'POSITION_IN_REQUESTER_DEPARTMENT',
        'POSITION_IN_DEPARTMENT',
        'SPECIFIC_USER',
      ], 'REQUESTER_DIRECT_MANAGER'),
      roleIds: listAttribute(metadata, 'roleIds'),
      positionIds: listAttribute(metadata, 'positionIds'),
      userIds: listAttribute(metadata, 'userIds'),
      departmentId: textAttribute(metadata, 'departmentId') || undefined,
      includeInactive: false,
    },
    actionNotificationTitle: textAttribute(metadata, 'notificationTitle'),
    actionNotificationMessage: textAttribute(metadata, 'notificationMessage'),
    nextFlow: (() => {
      const configuredNext = textAttribute(metadata, 'nextFlow')
      if (configuredNext) return configuredNext
      const usesLegacy =
        kind === 'APPROVAL' &&
        Boolean(textAttribute(metadata, 'approveFlow') || textAttribute(metadata, 'rejectFlow'))
      if (!usesLegacy && (kind === 'APPROVAL' || kind === 'ACTION') && outgoingFlows.length === 1) {
        return outgoingFlows[0].id
      }
      return ''
    })(),
    endResult: oneOf(textAttribute(metadata, 'endResult'), ['APPROVED', 'REJECTED'], 'APPROVED'),
  }
}

function selectionKind(type: string): BpmnNodeSelection['kind'] | null {
  if (type === 'bpmn:StartEvent') return 'START'
  if (type === 'bpmn:UserTask') return 'APPROVAL'
  if (type === 'bpmn:ServiceTask') return 'ACTION'
  if (type === 'bpmn:ExclusiveGateway') return 'CONDITION'
  if (type === 'bpmn:EndEvent') return 'END'
  if (type === 'bpmn:SequenceFlow') return 'SEQUENCE_FLOW'
  return null
}

function metadataFor(businessObject: BpmnBusinessObject): BpmnMetadata | undefined {
  return businessObject.extensionElements?.values?.find((value) => ['wf:Approval', 'wf:Condition', 'wf:Action', 'wf:End'].includes(value.$type))
}

function textAttribute(metadata: BpmnMetadata | undefined, key: string): string {
  const value = metadata?.[key]
  return typeof value === 'string' ? value : ''
}

function booleanAttributeWithDefault(metadata: BpmnMetadata | undefined, key: string, fallback: boolean): boolean {
  const value = metadata?.[key]
  if (value === true || value === 'true') return true
  if (value === false || value === 'false') return false
  return fallback
}

function positiveNumberAttribute(metadata: BpmnMetadata | undefined, key: string): number | undefined {
  const value = Number(metadata?.[key])
  return Number.isInteger(value) && value > 0 ? value : undefined
}

function listAttribute(metadata: BpmnMetadata | undefined, key: string): string[] {
  return textAttribute(metadata, key).split(',').map((value) => value.trim()).filter(Boolean)
}

function jsonAttribute(metadata: BpmnMetadata | undefined, key: string): unknown {
  const value = textAttribute(metadata, key)
  if (!value) return ''
  try { return JSON.parse(value) as unknown } catch { return value }
}

function oneOf<const T extends string>(value: string, values: readonly T[], fallback: T): T {
  return values.includes(value as T) ? value as T : fallback
}
