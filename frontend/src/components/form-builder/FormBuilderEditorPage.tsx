import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type DragEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  AlignLeft,
  ArrowDown,
  ArrowUp,
  Banknote,
  Calendar,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  CircleDot,
  Columns2,
  Columns3,
  Copy,
  Eye,
  GripVertical,
  Hash,
  Heading2,
  LayoutGrid,
  ListChecks,
  ListFilter,
  Lock,
  Mail,
  Paperclip,
  Phone,
  RectangleHorizontal,
  Search,
  SlidersHorizontal,
  SquareCheck,
  Table2,
  ToggleLeft,
  Trash2,
  Type,
  UserCheck,
  type LucideIcon,
} from 'lucide-react';
import { ApiError } from '../../services/api-client';
import {
  cloneFormDefinition,
  createFormDefinition,
  deleteFormDefinition,
  duplicateFormDefinition,
  getFormBuilderReferenceData,
  getFormDefinition,
  listFormGroups,
  revertFormDefinitionToDraft,
  updateFormDefinition,
} from '../../services/form-definitions.service';
import {
  cloneWorkflowDefinition,
  listWorkflowDefinitions,
} from '../../services/workflow-definitions.service';
import {
  formFieldTypes,
  type FormBuilderReferenceData,
  type FormCategory,
  type FormDefinition,
  type FormField,
  type FormGroup,
  type FormFieldType,
  type FormSettings,
} from '../../types/workflow';
import {
  applyCanvasDrop,
  canDropAtCanvasPlacement,
  cloneField,
  computeFieldRows,
  createField,
  createPresetField,
  defaultFieldPlaceholder,
  ensureSystemRequestFields,
  insertFieldAtIndex,
  isSystemRequestField,
  readFieldColumnSpan,
  readFieldNewRow,
  reindexFields,
  removeFieldAndRebalanceRows,
  requesterFieldPresets,
  updateFieldLabelAndGeneratedKey,
  validateFormBuilderDefinition,
  type CanvasDropPlacement,
  type CanvasDropTarget,
  type FieldColumnSpan,
  type FieldGridRow,
  type FormBuilderIssue,
} from '../../utils/form-builder';
import {
  replaceFieldKeyInFormula,
  replaceTableColumnKeyInFormula,
} from '../../utils/form-calculation';
import { currencyUnit, hasCurrencyUnit, normalizeSearchText } from '../../utils/formatters';
import { ORGANIZATION_UNIT_TYPE_LABELS } from '../../utils/organization-tree';
import { DefinitionStatusBadge } from '../StatusBadge';
import { ErrorState, LoadingState } from '../DataStates';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import type { AuthUser } from '../../types/auth';
import { FilterSelect } from '../ui/FilterSelect';
import { SurfaceCard } from '../ui/SurfaceCard';
import { UppercaseCodeInput } from '../ui/UppercaseCodeInput';
import { FormFieldProperties } from './FormFieldProperties';
import { FormBuilderRequestPreview } from './FormBuilderRequestPreview';
import { FormGroupFormModal } from './FormGroupFormModal';
import { DefinitionChangeHistory } from '../DefinitionChangeHistory';
interface FormBuilderEditorPageProps {
  formDefinitionId?: string;
  initialGroupId?: string;
  currentUser?: AuthUser;
  canCreate: boolean;
  canUpdate: boolean;
  canDeleteDraft: boolean;
  onBack: () => void;
  onNavigateCatalog: (groupId?: string) => void;
  onOpen: (id: string) => void;
  onConfigureWorkflow: (formDefinitionId: string) => void;
  onNotify: (message: string, tone?: 'success' | 'error') => void;
}

interface FormDraft {
  code: string;
  name: string;
  groupId: string;
  category: FormCategory | '';
  description: string;
  fields: FormField[];
  settings: FormSettings;
}

type EditorTab = 'DESIGN' | 'PREVIEW';
type SaveMode = 'SAVE_ONLY' | 'SAVE_AND_CONFIGURE';
type Confirmation = 'DELETE' | 'CLONE' | 'REVERT' | null;

interface DuplicateDraft {
  code: string;
  name: string;
}

type DragSource =
  | { kind: 'CANVAS_FIELD'; index: number }
  | { kind: 'PALETTE_TYPE'; fieldType: FormFieldType }
  | { kind: 'PALETTE_PRESET'; presetKey: string };

type DropIndicator =
  | {
      kind: 'FIELD';
      index: number;
      rowIndex: number;
      placement: CanvasDropPlacement;
    }
  | { kind: 'SHEET_END' };

const fieldLabels: Record<FormFieldType, string> = {
  TEXT: 'Văn bản',
  TEXTAREA: 'Văn bản (nhiều dòng)',
  NUMBER: 'Số',
  CURRENCY: 'Tiền tệ',
  EMAIL: 'Email',
  PHONE: 'Điện thoại',
  DATE: 'Ngày',
  DATETIME: 'Ngày và giờ',
  SELECT: 'Danh sách chọn',
  MULTI_SELECT: 'Danh sách chọn',
  RADIO: 'Ô đánh dấu',
  CHECKBOX: 'Ô đánh dấu',
  BOOLEAN: 'Có / Không',
  FILE: 'Tệp đính kèm',
  TABLE: 'Bảng dữ liệu',
  SECTION: 'Tiêu đề phân đoạn',
};

const paletteFieldTypes = formFieldTypes.filter(
  (type) => type !== 'MULTI_SELECT' && type !== 'CHECKBOX' && type !== 'TEXTAREA',
);

const fieldTypeIcons: Record<FormFieldType, LucideIcon> = {
  TEXT: Type,
  TEXTAREA: AlignLeft,
  NUMBER: Hash,
  CURRENCY: Banknote,
  EMAIL: Mail,
  PHONE: Phone,
  DATE: Calendar,
  DATETIME: CalendarClock,
  SELECT: ListFilter,
  MULTI_SELECT: ListChecks,
  RADIO: CircleDot,
  CHECKBOX: SquareCheck,
  BOOLEAN: ToggleLeft,
  FILE: Paperclip,
  TABLE: Table2,
  SECTION: Heading2,
};

const spanShortLabels: Record<FieldColumnSpan, string> = {
  12: '1 cột',
  6: '2 cột',
  4: '3 cột',
  3: '4 cột',
};

const spanIcons: Record<FieldColumnSpan, LucideIcon> = {
  12: RectangleHorizontal,
  6: Columns2,
  4: Columns3,
  3: LayoutGrid,
};

export function FormBuilderEditorPage({
  formDefinitionId,
  initialGroupId,
  currentUser,
  canCreate,
  canUpdate,
  canDeleteDraft,
  onBack,
  onNavigateCatalog,
  onOpen,
  onConfigureWorkflow,
  onNotify,
}: FormBuilderEditorPageProps) {
  const [previewCreatedAt] = useState(() => new Date().toISOString());
  const [definition, setDefinition] = useState<FormDefinition | null>(null);
  const [draft, setDraft] = useState<FormDraft>(() =>
    emptyDraft(initialGroupId),
  );
  const [originalFingerprint, setOriginalFingerprint] = useState(() =>
    fingerprint(emptyDraft(initialGroupId)),
  );
  const [formGroups, setFormGroups] = useState<FormGroup[]>([]);
  const [referenceData, setReferenceData] = useState<FormBuilderReferenceData>({
    departments: [],
    positions: [],
  });
  const [selectedIndex, setSelectedIndex] = useState<number | null>(0);
  const [inlineEditingIndex, setInlineEditingIndex] = useState<number | null>(
    null,
  );
  const [tab, setTab] = useState<EditorTab>('DESIGN');
  const [isInfoCollapsed, setIsInfoCollapsed] = useState(false);
  const [isScopeCollapsed, setIsScopeCollapsed] = useState(false);
  const [isLoading, setIsLoading] = useState(Boolean(formDefinitionId));
  const [loadError, setLoadError] = useState(false);
  const [reloadVersion, setReloadVersion] = useState(0);
  const [savingMode, setSavingMode] = useState<SaveMode | null>(null);
  const [numericDisplayRevision, setNumericDisplayRevision] = useState(0);
  const [isCloning, setIsCloning] = useState(false);
  const [isReverting, setIsReverting] = useState(false);
  const [isDuplicating, setIsDuplicating] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isManagingGroups, setIsManagingGroups] = useState(false);
  const [confirmation, setConfirmation] = useState<Confirmation>(null);
  const [isMoreMenuOpen, setIsMoreMenuOpen] = useState(false);
  const [isDuplicateDialogOpen, setIsDuplicateDialogOpen] = useState(false);
  const [duplicateDraft, setDuplicateDraft] = useState<DuplicateDraft>({ code: '', name: '' });
  const [duplicateErrors, setDuplicateErrors] = useState<Partial<DuplicateDraft>>({});
  const [duplicateTouched, setDuplicateTouched] = useState<{ code?: boolean; name?: boolean }>({});
  const [touchedFields, setTouchedFields] = useState<{
    code?: boolean;
    name?: boolean;
    groupId?: boolean;
    accessScope?: boolean;
  }>({});
  const [showValidation, setShowValidation] = useState(false);
  const [serverIssues, setServerIssues] = useState<FormBuilderIssue[]>([]);
  const [generalError, setGeneralError] = useState('');
  const [deptSearch, setDeptSearch] = useState('');
  const [posSearch, setPosSearch] = useState('');
  const [collapsedScopeIds, setCollapsedScopeIds] = useState<Set<string>>(() => new Set());
  const [dragSource, setDragSource] = useState<DragSource | null>(null);
  const [dropIndicator, setDropIndicator] = useState<DropIndicator | null>(
    null,
  );
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const duplicateCodeInputRef = useRef<HTMLInputElement>(null);
  const duplicateNameInputRef = useRef<HTMLInputElement>(null);
  const descriptionTextareaRef = useRef<HTMLTextAreaElement>(null);
  const canvasContentRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const dropLineRef = useRef<HTMLDivElement>(null);
  const dragPreviewRef = useRef<HTMLDivElement>(null);
  const emptyDragImageRef = useRef<HTMLCanvasElement>(null);
  const pointerRef = useRef({ x: 0, y: 0 });
  const dragSourceRef = useRef<DragSource | null>(null);

  useEffect(() => {
    const movePreview = (event: globalThis.DragEvent) => {
      if (!dragSourceRef.current) return;
      pointerRef.current = { x: event.clientX, y: event.clientY };
      positionDragPreview(dragPreviewRef.current, pointerRef.current);
    };
    document.addEventListener('dragover', movePreview, true);
    return () => document.removeEventListener('dragover', movePreview, true);
  }, []);

  useLayoutEffect(() => {
    if (dragSource) positionDragPreview(dragPreviewRef.current, pointerRef.current);
  }, [dragSource]);

  useEffect(() => {
    let current = true;
    void listFormGroups()
      .then((groups) => {
        if (current) setFormGroups(groups);
      })
      .catch(() => {
        if (current) setFormGroups([]);
      });
    void getFormBuilderReferenceData()
      .then((data) => {
        if (current) setReferenceData(data);
      })
      .catch(() => {
        if (current) setReferenceData({ departments: [], positions: [] });
      });
    return () => {
      current = false;
    };
  }, []);

  useEffect(() => {
    if (!formDefinitionId) return;
    let current = true;
    void getFormDefinition(formDefinitionId)
      .then((item) => {
        if (!current) return;
        const next = toDraft(item);
        setDefinition(item);
        setDraft(next);
        setOriginalFingerprint(fingerprint(next));
        setSelectedIndex(item.fields.length ? 0 : null);
        setDeptSearch('');
        setIsScopeCollapsed(false);
        setLoadError(false);
      })
      .catch(() => {
        if (current) setLoadError(true);
      })
      .finally(() => {
        if (current) setIsLoading(false);
      });
    return () => {
      current = false;
    };
  }, [formDefinitionId, reloadVersion]);

  const isNew = !formDefinitionId && !definition;
  const isDraft = isNew || definition?.status === 'DRAFT';
  const canRevertToDraft =
    definition?.status === 'PUBLISHED' &&
    definition.hasRequests === false &&
    canUpdate;
  const isEditable = isDraft && (isNew ? canCreate : canUpdate);
  const isSaving = savingMode !== null;
  const isDirty = fingerprint(draft) !== originalFingerprint;
  const emptyFormulaIssues = useMemo(
    () => findEmptyFormulaIssues(draft.fields),
    [draft.fields],
  );
  const clientIssues = useMemo(
    () =>
      validateFormBuilderDefinition(
        draft.code,
        draft.name,
        draft.fields,
        draft.settings,
        draft.groupId,
      ),
    [draft],
  );
  const submitIssues = useMemo(
    () => [...clientIssues, ...emptyFormulaIssues],
    [clientIssues, emptyFormulaIssues],
  );
  const displayedIssues = useMemo(
    () => (showValidation ? [...submitIssues, ...serverIssues] : serverIssues),
    [showValidation, submitIssues, serverIssues],
  );
  const propertyIssues = useMemo(() => {
    if (selectedIndex === null) return displayedIssues;
    const currentFieldPrefix = `fields.${selectedIndex}`;
    const fieldClientIssues = clientIssues.filter((issue) =>
      issue.path.startsWith(currentFieldPrefix),
    );
    const combined = [...displayedIssues];
    for (const issue of fieldClientIssues) {
      if (!combined.some((item) => item.path === issue.path && item.message === issue.message)) {
        combined.push(issue);
      }
    }
    return combined;
  }, [displayedIssues, selectedIndex, clientIssues]);
  const selectedField =
    selectedIndex === null ? null : (draft.fields[selectedIndex] ?? null);
  const fieldRows = useMemo(
    () => computeFieldRows(draft.fields),
    [draft.fields],
  );

  useLayoutEffect(() => {
    const sheet = sheetRef.current;
    const line = dropLineRef.current;
    if (!sheet || !line || !dropIndicator) return;

    const placeLine = () => {
      const bounds = dropLineBounds(sheet, dropIndicator, fieldRows);
      if (!bounds) {
        line.hidden = true;
        return;
      }
      line.hidden = false;
      const sheetRect = sheet.getBoundingClientRect();
      line.style.left = `${bounds.left - sheetRect.left - sheet.clientLeft}px`;
      line.style.top = `${bounds.top - sheetRect.top - sheet.clientTop}px`;
      line.style.width = `${bounds.width}px`;
      line.style.height = `${bounds.height}px`;
    };

    placeLine();
    const observer = new ResizeObserver(placeLine);
    observer.observe(sheet);
    return () => observer.disconnect();
  }, [dropIndicator, fieldRows]);

  const codeError =
    displayedIssues.find((issue) => issue.path === 'code')?.message ??
    (touchedFields.code
      ? clientIssues.find((issue) => issue.path === 'code')?.message
      : undefined);
  const nameError =
    displayedIssues.find((issue) => issue.path === 'name')?.message ??
    (touchedFields.name
      ? clientIssues.find((issue) => issue.path === 'name')?.message
      : undefined);
  const groupError =
    displayedIssues.find((issue) => issue.path === 'groupId')?.message ??
    (touchedFields.groupId
      ? clientIssues.find((issue) => issue.path === 'groupId')?.message
      : undefined);

  const isAllScope = draft.settings.accessScope !== 'RESTRICTED';
  const selectedDeptIds = useMemo(
    () => draft.settings.allowedDepartmentIds ?? [],
    [draft.settings.allowedDepartmentIds],
  );
  const selectedPositionCodes = useMemo(
    () =>
      [...new Set(
        (draft.settings.allowedPositionCodes ?? [])
          .map((code) => code.trim().toUpperCase())
          .filter(Boolean),
      )],
    [draft.settings.allowedPositionCodes],
  );
  const accessScopeError =
    displayedIssues.find((issue) => issue.path === 'settings.accessScope')?.message ??
    (touchedFields.accessScope &&
    !isAllScope &&
    (selectedDeptIds.length === 0 || selectedPositionCodes.length === 0)
      ? clientIssues.find((issue) => issue.path === 'settings.accessScope')?.message ??
        (selectedDeptIds.length === 0 && selectedPositionCodes.length === 0
          ? 'Vui lòng chọn ít nhất một phòng ban và một chức danh.'
          : selectedDeptIds.length === 0
            ? 'Vui lòng chọn ít nhất một phòng ban.'
            : 'Vui lòng chọn ít nhất một chức danh.')
      : undefined);

  const departmentTreeRows = useMemo(
    () => buildDepartmentTreeRows(referenceData.departments),
    [referenceData.departments],
  );
  const departmentHierarchy = useMemo(() => {
    const childrenByParent = new Map<string, string[]>();
    const descendantsById = new Map<string, string[]>();
    const ancestorsById = new Map<string, string[]>();

    for (const row of departmentTreeRows) {
      ancestorsById.set(row.department.id, row.ancestorIds);
      childrenByParent.set(row.department.id, []);
    }
    for (const row of departmentTreeRows) {
      const parentId = row.department.parentId;
      if (parentId && parentId !== row.department.id && childrenByParent.has(parentId)) {
        childrenByParent.get(parentId)?.push(row.department.id);
      }
      for (const ancestorId of row.ancestorIds) {
        const list = descendantsById.get(ancestorId) ?? [];
        list.push(row.department.id);
        descendantsById.set(ancestorId, list);
      }
    }
    return { childrenByParent, descendantsById, ancestorsById };
  }, [departmentTreeRows]);

  const normalizedDeptSearch = normalizeSearchText(deptSearch.trim());
  const visibleDepartments = useMemo(() => {
    if (normalizedDeptSearch) {
      return departmentTreeRows.filter((row) =>
        normalizeSearchText(
          `${row.department.name} ${row.department.code} ${row.parentTrail}`,
        ).includes(normalizedDeptSearch),
      );
    }
    return departmentTreeRows.filter(
      (row) => !row.ancestorIds.some((ancestorId) => collapsedScopeIds.has(ancestorId)),
    );
  }, [collapsedScopeIds, departmentTreeRows, normalizedDeptSearch]);

  const selectedDeptSet = useMemo(
    () => new Set(selectedDeptIds),
    [selectedDeptIds],
  );
  const effectiveSelectedSet = useMemo(() => {
    const next = new Set<string>();
    for (const row of departmentTreeRows) {
      if (
        selectedDeptSet.has(row.department.id) ||
        row.ancestorIds.some((ancestorId) => selectedDeptSet.has(ancestorId))
      ) {
        next.add(row.department.id);
      }
    }
    return next;
  }, [departmentTreeRows, selectedDeptSet]);

  const departmentCheckStateMap = useMemo(() => {
    const map = new Map<string, { checked: boolean; indeterminate: boolean }>();
    for (const row of departmentTreeRows) {
      const descIds = departmentHierarchy.descendantsById.get(row.department.id) ?? [];
      if (descIds.length === 0) {
        map.set(row.department.id, {
          checked: effectiveSelectedSet.has(row.department.id),
          indeterminate: false,
        });
      } else {
        const selectedDescCount = descIds.filter((id) => effectiveSelectedSet.has(id)).length;
        const checked =
          effectiveSelectedSet.has(row.department.id) || selectedDescCount === descIds.length;
        const indeterminate = !checked && selectedDescCount > 0;
        map.set(row.department.id, { checked, indeterminate });
      }
    }
    return map;
  }, [departmentHierarchy.descendantsById, departmentTreeRows, effectiveSelectedSet]);

  const effectiveSelectedRows = useMemo(
    () =>
      departmentTreeRows.filter((row) =>
        effectiveSelectedSet.has(row.department.id),
      ),
    [departmentTreeRows, effectiveSelectedSet],
  );
  const availablePositionCodes = useMemo(() => {
    const codes = new Set<string>();
    for (const row of effectiveSelectedRows) {
      for (const code of row.department.positionCodes ?? []) {
        const normalized = code.trim().toUpperCase();
        if (normalized) codes.add(normalized);
      }
    }
    return codes;
  }, [effectiveSelectedRows]);
  const positionNameByCode = useMemo(() => {
    const map = new Map<string, string>();
    for (const position of referenceData.positions) {
      const code = position.code.trim().toUpperCase();
      if (code && !map.has(code)) {
        map.set(code, position.name);
      }
    }
    return map;
  }, [referenceData.positions]);
  const availablePositions = useMemo(() => {
    const seenCodes = new Set<string>();
    const list: Array<{ code: string; name: string }> = [];
    for (const position of referenceData.positions) {
      const code = position.code.trim().toUpperCase();
      if (!code || !availablePositionCodes.has(code) || seenCodes.has(code)) continue;
      seenCodes.add(code);
      list.push({ code, name: position.name });
    }
    return list;
  }, [availablePositionCodes, referenceData.positions]);
  const selectedPositionSet = useMemo(
    () => new Set(selectedPositionCodes),
    [selectedPositionCodes],
  );
  const normalizedPosSearch = normalizeSearchText(posSearch.trim());
  const visiblePositions = useMemo(() => {
    if (!normalizedPosSearch) return availablePositions;
    return availablePositions.filter((position) =>
      normalizeSearchText(`${position.name} ${position.code}`).includes(normalizedPosSearch),
    );
  }, [availablePositions, normalizedPosSearch]);
  const allVisiblePositionsSelected =
    visiblePositions.length > 0 &&
    visiblePositions.every((position) => selectedPositionSet.has(position.code));
  const someVisiblePositionsSelected = visiblePositions.some((position) =>
    selectedPositionSet.has(position.code),
  );
  const selectedScopeSummary = useMemo(() => {
    if (isAllScope) return 'Toàn công ty';
    return `${effectiveSelectedRows.length} phòng ban · ${selectedPositionCodes.length} chức danh`;
  }, [effectiveSelectedRows.length, isAllScope, selectedPositionCodes.length]);
  const selectedScopeTooltip = useMemo(() => {
    const names = [
      ...effectiveSelectedRows.map((row) => row.department.name),
      ...selectedPositionCodes.map((code) => positionNameByCode.get(code) ?? code),
    ];
    return names.length > 0 ? names.join(', ') : undefined;
  }, [effectiveSelectedRows, positionNameByCode, selectedPositionCodes]);

  const toggleScopeNodeCollapse = (id: string) => {
    setCollapsedScopeIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const applyEffectiveDepartmentSelection = (nextEffective: Set<string>) => {
    for (let i = departmentTreeRows.length - 1; i >= 0; i -= 1) {
      const row = departmentTreeRows[i];
      const children = departmentHierarchy.childrenByParent.get(row.department.id) ?? [];
      if (children.length > 0 && children.every((childId) => nextEffective.has(childId))) {
        nextEffective.add(row.department.id);
      }
    }

    const dedupedIds = departmentTreeRows
      .filter(
        (row) =>
          nextEffective.has(row.department.id) &&
          !row.ancestorIds.some((ancestorId) => nextEffective.has(ancestorId)),
      )
      .map((row) => row.department.id);

    const nextVisibleCodes = new Set<string>();
    for (const row of departmentTreeRows) {
      if (!nextEffective.has(row.department.id)) continue;
      for (const code of row.department.positionCodes ?? []) {
        const normalized = code.trim().toUpperCase();
        if (normalized) nextVisibleCodes.add(normalized);
      }
    }

    const nextPositionCodeSet = new Set<string>(
      selectedPositionCodes.filter((code) => nextVisibleCodes.has(code)),
    );
    for (const code of nextVisibleCodes) {
      if (!availablePositionCodes.has(code)) {
        nextPositionCodeSet.add(code);
      }
    }

    setTouchedFields((current) => ({ ...current, accessScope: true }));
    changeDraft({
      settings: {
        ...draft.settings,
        accessScope: 'RESTRICTED',
        allowedDepartmentIds: dedupedIds,
        allowedPositionCodes: orderPositionCodes(nextPositionCodeSet, referenceData.positions),
      },
    });
  };

  const setAccessScopeMode = (mode: 'ALL' | 'RESTRICTED') => {
    if (mode === 'ALL') {
      setDeptSearch('');
      setPosSearch('');
      setTouchedFields((current) => ({ ...current, accessScope: false }));
      changeDraft({
        settings: {
          ...draft.settings,
          accessScope: 'ALL',
          allowedDepartmentIds: [],
          allowedPositionCodes: [],
        },
      });
      return;
    }

    setIsScopeCollapsed(false);
    setTouchedFields((current) => ({ ...current, accessScope: false }));
    changeDraft({
      settings: {
        ...draft.settings,
        accessScope: 'RESTRICTED',
        allowedDepartmentIds: selectedDeptIds,
        allowedPositionCodes: selectedPositionCodes,
      },
    });
  };

  const toggleAllowedDepartmentId = (id: string) => {
    const nextEffective = new Set(effectiveSelectedSet);
    const isCurrentlyChecked = departmentCheckStateMap.get(id)?.checked ?? false;
    const subtreeIds = [id, ...(departmentHierarchy.descendantsById.get(id) ?? [])];

    if (isCurrentlyChecked) {
      for (const targetId of subtreeIds) nextEffective.delete(targetId);
      for (const ancestorId of departmentHierarchy.ancestorsById.get(id) ?? []) {
        nextEffective.delete(ancestorId);
      }
    } else {
      for (const targetId of subtreeIds) nextEffective.add(targetId);
    }

    applyEffectiveDepartmentSelection(nextEffective);
  };

  const clearAllowedDepartments = () => {
    setPosSearch('');
    setTouchedFields((current) => ({ ...current, accessScope: true }));
    changeDraft({
      settings: {
        ...draft.settings,
        accessScope: 'RESTRICTED',
        allowedDepartmentIds: [],
        allowedPositionCodes: [],
      },
    });
  };

  const toggleAllowedPositionCode = (code: string) => {
    const normalized = code.trim().toUpperCase();
    const nextSet = new Set(selectedPositionSet);
    if (nextSet.has(normalized)) nextSet.delete(normalized);
    else nextSet.add(normalized);
    setTouchedFields((current) => ({ ...current, accessScope: true }));
    changeDraft({
      settings: {
        ...draft.settings,
        accessScope: 'RESTRICTED',
        allowedPositionCodes: orderPositionCodes(nextSet, referenceData.positions),
      },
    });
  };

  const selectAllVisiblePositions = () => {
    const nextSet = new Set(selectedPositionSet);
    for (const position of visiblePositions) {
      nextSet.add(position.code);
    }
    setTouchedFields((current) => ({ ...current, accessScope: true }));
    changeDraft({
      settings: {
        ...draft.settings,
        accessScope: 'RESTRICTED',
        allowedPositionCodes: orderPositionCodes(nextSet, referenceData.positions),
      },
    });
  };

  const clearVisiblePositions = () => {
    const visibleSet = new Set(visiblePositions.map((position) => position.code));
    const nextSet = new Set(
      selectedPositionCodes.filter((code) => !visibleSet.has(code)),
    );
    setTouchedFields((current) => ({ ...current, accessScope: true }));
    changeDraft({
      settings: {
        ...draft.settings,
        accessScope: 'RESTRICTED',
        allowedPositionCodes: orderPositionCodes(nextSet, referenceData.positions),
      },
    });
  };

  useEffect(() => {
    const el = descriptionTextareaRef.current;
    if (!el || isInfoCollapsed) return;
    el.style.height = 'auto';
    el.style.height = `${Math.max(el.scrollHeight, 52)}px`;
  }, [draft.description, isInfoCollapsed]);

  useEffect(() => {
    const canvas = canvasContentRef.current;
    if (!canvas || selectedIndex === null) return;
    const selected = canvas.querySelector<HTMLElement>(`[data-field-index="${selectedIndex}"]`);
    if (!selected) return;
    const bounds = canvas.getBoundingClientRect();
    const fieldBounds = selected.getBoundingClientRect();
    const top = fieldBounds.top - bounds.top - canvas.clientTop;
    const bottom = fieldBounds.bottom - bounds.top - canvas.clientTop;
    if (top < 12 || fieldBounds.height > canvas.clientHeight - 24) {
      canvas.scrollTop += top - 12;
    } else if (bottom > canvas.clientHeight - 12) {
      canvas.scrollTop += bottom - canvas.clientHeight + 12;
    }
  }, [selectedIndex, draft.fields.length, tab]);

  const previewDefinition = useMemo<FormDefinition>(
    () => ({
      id: definition?.id ?? 'preview',
      code: draft.code || 'FORM_PREVIEW',
      version: definition?.version ?? 1,
      name: draft.name || 'Biểu mẫu chưa đặt tên',
      ...(draft.groupId
        ? { group: formGroups.find((group) => group.id === draft.groupId) }
        : {}),
      ...(draft.category ? { category: draft.category } : {}),
      description: draft.description || undefined,
      status: definition?.status ?? 'DRAFT',
      fields: reindexFields(draft.fields),
      settings: draft.settings,
      createdAt: definition?.createdAt ?? previewCreatedAt,
      updatedAt: definition?.updatedAt ?? previewCreatedAt,
    }),
    [definition, draft, formGroups, previewCreatedAt],
  );

  useEffect(() => {
    window.dispatchEvent(
      new CustomEvent('workflow:unsaved-change', { detail: isDirty }),
    );
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (!isDirty) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      window.removeEventListener('beforeunload', beforeUnload);
      window.dispatchEvent(
        new CustomEvent('workflow:unsaved-change', { detail: false }),
      );
    };
  }, [isDirty]);

  useEffect(() => {
    if (!isMoreMenuOpen) return;
    function handlePointerDown(event: MouseEvent) {
      if (moreMenuRef.current && !moreMenuRef.current.contains(event.target as Node)) {
        setIsMoreMenuOpen(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setIsMoreMenuOpen(false);
    }
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isMoreMenuOpen]);

  function changeDraft(patch: Partial<FormDraft>) {
    if (isSaving) return;
    setDraft((current) => ({ ...current, ...patch }));
    setServerIssues([]);
    setGeneralError('');
  }

  function updateField(index: number, field: FormField) {
    const previousField = draft.fields[index];
    const previousKey = previousField?.key;
    const isGeneratedFieldKey = Boolean(
      previousKey && /^field_\d+$/.test(previousKey) && previousKey !== field.key,
    );
    const colKeyChanges: Array<{ oldKey: string; newKey: string }> = [];
    if (
      previousField?.type === 'TABLE' &&
      field.type === 'TABLE' &&
      previousField.tableConfig?.columns &&
      field.tableConfig?.columns &&
      previousField.tableConfig.columns.length === field.tableConfig.columns.length
    ) {
      field.tableConfig.columns.forEach((col, colIdx) => {
        const oldCol = previousField.tableConfig?.columns[colIdx];
        if (oldCol && /^column_\d+$/.test(oldCol.key) && oldCol.key !== col.key) {
          colKeyChanges.push({ oldKey: oldCol.key, newKey: col.key });
        }
      });
    }
    changeDraft({
      fields: draft.fields.map((item, itemIndex) => {
        if (itemIndex === index) return field;
        if (!isGeneratedFieldKey && colKeyChanges.length === 0) return item;
        let nextFormula = item.formula;
        if (nextFormula && isGeneratedFieldKey && previousKey) {
          nextFormula = replaceFieldKeyInFormula(nextFormula, previousKey, field.key);
        }
        if (nextFormula && colKeyChanges.length > 0) {
          for (const change of colKeyChanges) {
            nextFormula = replaceTableColumnKeyInFormula(
              nextFormula,
              field.key,
              change.oldKey,
              change.newKey,
            );
          }
        }
        return nextFormula !== item.formula
          ? { ...item, formula: nextFormula }
          : item;
      }),
    });
  }

  function toggleFieldWidth(index: number) {
    const field = draft.fields[index];
    if (!field || field.type === 'TABLE' || field.type === 'SECTION') return;
    const currentSpan = readFieldColumnSpan(field);
    const nextSpan: FieldColumnSpan = currentSpan === 12 ? 6 : 12;
    const { newRow: _newRow, ...restLayout } = field.layout ?? {};
    updateField(index, {
      ...field,
      layout:
        nextSpan === 12
          ? { ...restLayout, columnSpan: 12 }
          : { ...(field.layout ?? {}), columnSpan: nextSpan },
    });
  }

  function addField(type: FormFieldType, targetIndex?: number) {
    const inserted = insertFieldAtIndex(
      draft.fields,
      createField(type, draft.fields),
      targetIndex,
    );
    changeDraft({ fields: inserted.fields });
    setSelectedIndex(inserted.selectedIndex);
    setTab('DESIGN');
  }

  function addPresetField(presetKey: string, targetIndex?: number) {
    const inserted = insertFieldAtIndex(
      draft.fields,
      createPresetField(presetKey, draft.fields),
      targetIndex,
    );
    changeDraft({ fields: inserted.fields });
    setSelectedIndex(inserted.selectedIndex);
    setTab('DESIGN');
  }

  function duplicateField(index: number) {
    if (isSystemRequestField(draft.fields[index])) return;
    const copy = cloneField(draft.fields[index], draft.fields);
    const next = [
      ...draft.fields.slice(0, index + 1),
      copy,
      ...draft.fields.slice(index + 1),
    ];
    changeDraft({ fields: reindexFields(next) });
    setSelectedIndex(index + 1);
  }

  function deleteField(index: number) {
    if (isSystemRequestField(draft.fields[index])) return;
    const next = removeFieldAndRebalanceRows(draft.fields, index);
    changeDraft({ fields: next });
    if (!next.length) setSelectedIndex(null);
    else setSelectedIndex(Math.min(index, next.length - 1));
  }

  function moveField(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= draft.fields.length) return;
    const next = [...draft.fields];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    changeDraft({ fields: reindexFields(next) });
    setSelectedIndex(target);
  }

  function beginDrag(event: DragEvent<HTMLElement>, source: DragSource) {
    if (!isEditable || isSaving) return;
    canvasContentRef.current?.setAttribute('data-dragging', 'true');
    dragSourceRef.current = source;
    pointerRef.current = { x: event.clientX, y: event.clientY };
    setDragSource(source);
    // The in-page preview is opaque and can be painted above the drop line.
    if (emptyDragImageRef.current) {
      event.dataTransfer.setDragImage(emptyDragImageRef.current, 0, 0);
    }
    event.dataTransfer.effectAllowed =
      source.kind === 'CANVAS_FIELD' ? 'move' : 'copyMove';
    const serialized = JSON.stringify(source);
    event.dataTransfer.setData(
      'application/x-workflow-form-builder',
      serialized,
    );
    event.dataTransfer.setData('text/plain', serialized);
  }

  function clearDragState() {
    canvasContentRef.current?.removeAttribute('data-dragging');
    dragSourceRef.current = null;
    setDragSource(null);
    setDropIndicator(null);
  }

  function commitDrop(event: DragEvent<HTMLElement>, target: CanvasDropTarget) {
    if (!isEditable || isSaving) return;
    event.preventDefault();
    event.stopPropagation();
    const resolved =
      dragSourceRef.current ??
      dragSource ??
      parseDragSource(
        event.dataTransfer.getData('application/x-workflow-form-builder') ||
          event.dataTransfer.getData('text/plain'),
      );
    clearDragState();
    if (!resolved) return;

    const payload = resolved.kind === 'CANVAS_FIELD'
      ? ({ kind: 'MOVE_FIELD', fromIndex: resolved.index } as const)
      : ({
          kind: 'NEW_FIELD',
          field: resolved.kind === 'PALETTE_PRESET'
            ? createPresetField(resolved.presetKey, draft.fields)
            : createField(resolved.fieldType, draft.fields),
        } as const);

    const applied = applyCanvasDrop(draft.fields, target, payload);
    if (applied.changed) {
      changeDraft({ fields: applied.fields });
    }
    setSelectedIndex(applied.selectedIndex);
    setTab('DESIGN');
  }

  async function persistDraft(mode: SaveMode) {
    if (!isEditable || isSaving) return;
    if (submitIssues.length) {
      setShowValidation(true);
      setTab('DESIGN');
      if (submitIssues[0].path === 'settings.accessScope') {
        setIsScopeCollapsed(false);
      } else if (isTopFormIssuePath(submitIssues[0].path)) {
        setIsInfoCollapsed(false);
      }
      focusIssue(submitIssues[0], setSelectedIndex);
      return;
    }
    if (!isDirty && definition) {
      if (mode === 'SAVE_AND_CONFIGURE') {
        onConfigureWorkflow(definition.id);
      }
      return;
    }
    setSavingMode(mode);
    setGeneralError('');
    setServerIssues([]);
    try {
      const fields = reindexFields(draft.fields);
      const isCreating = !definition;
      const saved = definition
        ? await updateFormDefinition(definition.id, {
            code: draft.code.trim().toUpperCase(),
            name: draft.name.trim(),
            groupId: draft.groupId,
            category: draft.category || null,
            description: draft.description.trim(),
            fields,
            settings: draft.settings,
          })
        : await createFormDefinition({
            code: draft.code.trim().toUpperCase(),
            name: draft.name.trim(),
            groupId: draft.groupId,
            ...(draft.category ? { category: draft.category } : {}),
            description: draft.description.trim(),
            fields,
            settings: draft.settings,
          });
      const next = toDraft(saved);
      setDefinition(saved);
      setDraft(next);
      setOriginalFingerprint(fingerprint(next));
      setShowValidation(false);
      setNumericDisplayRevision((revision) => revision + 1);
      setTouchedFields({});
      window.dispatchEvent(
        new CustomEvent('workflow:unsaved-change', { detail: false }),
      );

      if (mode === 'SAVE_AND_CONFIGURE') {
        onNotify(
          isCreating
            ? 'Tạo biểu mẫu nháp thành công.'
            : 'Lưu thay đổi biểu mẫu thành công.',
        );
        onConfigureWorkflow(saved.id);
        return;
      }

      onNotify(
        isCreating ? 'Đã tạo biểu mẫu nháp.' : 'Đã lưu thay đổi biểu mẫu.',
      );
      if (isCreating) {
        onOpen(saved.id);
      }
    } catch (error) {
      handleSaveError(error);
    } finally {
      setSavingMode(null);
    }
  }

  function handleSaveError(error: unknown) {
    if (error instanceof ApiError && error.code === 'FORM_HAS_REQUESTS') {
      setDefinition((current) => (current ? { ...current, hasRequests: true } : current));
    }
    if (error instanceof ApiError && error.field) {
      const issue = {
        path: normalizeServerPath(error.field),
        message: error.message,
      };
      setServerIssues([issue]);
      setShowValidation(true);
      setTab('DESIGN');
      if (issue.path === 'settings.accessScope') {
        setIsScopeCollapsed(false);
      } else if (isTopFormIssuePath(issue.path)) {
        setIsInfoCollapsed(false);
      }
      focusIssue(issue, setSelectedIndex);
      return;
    }
    const message =
      error instanceof Error ? error.message : 'Không thể lưu biểu mẫu.';
    setGeneralError(message);
    onNotify(message, 'error');
  }

  async function revertToDraft() {
    if (!definition || isReverting) return;
    setIsReverting(true);
    try {
      const reverted = await revertFormDefinitionToDraft(definition.id);
      const next = toDraft(reverted);
      setDefinition(reverted);
      setDraft(next);
      setOriginalFingerprint(fingerprint(next));
      setConfirmation(null);
      setGeneralError('');
      onNotify('Đã thu hồi biểu mẫu về trạng thái nháp để chỉnh sửa.');
    } catch (error) {
      if (error instanceof ApiError && error.code === 'FORM_HAS_REQUESTS') {
        setDefinition((current) => (current ? { ...current, hasRequests: true } : current));
        setConfirmation(null);
      }
      onNotify(
        error instanceof Error
          ? error.message
          : 'Không thể thu hồi biểu mẫu về nháp.',
        'error',
      );
    } finally {
      setIsReverting(false);
    }
  }

  async function cloneVersion() {
    if (!definition || isCloning) return;
    setIsCloning(true);
    try {
      const cloned = await cloneFormDefinition(definition.id);
      let clonedWorkflowVersion: number | undefined;
      try {
        const existingDraft = await listWorkflowDefinitions({
          formDefinitionId: cloned.id,
          status: 'DRAFT',
          limit: 1,
        });
        if (existingDraft.data[0]) {
          clonedWorkflowVersion = existingDraft.data[0].version;
        } else {
          const publishedSource = await listWorkflowDefinitions({
            formDefinitionId: definition.id,
            status: 'PUBLISHED',
            limit: 1,
          });
          const fallbackSource = publishedSource.data[0]
            ? publishedSource
            : await listWorkflowDefinitions({ formDefinitionId: definition.id, limit: 1 });
          const sourceWorkflow = fallbackSource.data[0];
          if (sourceWorkflow) {
            const clonedWorkflow = await cloneWorkflowDefinition(sourceWorkflow.id, {
              formDefinitionId: cloned.id,
            });
            clonedWorkflowVersion = clonedWorkflow.version;
          }
        }
      } catch {
        // Keep the cloned form draft even if companion workflow cloning is skipped or unauthorized.
      }
      onNotify(
        clonedWorkflowVersion !== undefined
          ? `Đã tạo cặp phiên bản nháp Biểu mẫu v${cloned.version} và Quy trình v${clonedWorkflowVersion} để chỉnh sửa.`
          : `Đã tạo phiên bản ${cloned.version} để chỉnh sửa.`,
      );
      setConfirmation(null);
      onOpen(cloned.id);
    } catch (error) {
      onNotify(
        error instanceof Error
          ? error.message
          : 'Không thể tạo phiên bản nháp.',
        'error',
      );
    } finally {
      setIsCloning(false);
    }
  }

  function validateDuplicateFields(nextDraft: DuplicateDraft): Partial<DuplicateDraft> {
    const code = nextDraft.code.trim().toUpperCase();
    const name = nextDraft.name.trim();
    const errors: Partial<DuplicateDraft> = {};
    if (!code) errors.code = 'Mã biểu mẫu là bắt buộc.';
    else if (!/^[A-Z][A-Z0-9_]*$/.test(code)) {
      errors.code = 'Mã chỉ gồm chữ in hoa, số và dấu gạch dưới.';
    }
    if (!name) errors.name = 'Tên biểu mẫu là bắt buộc.';
    return errors;
  }

  function openDuplicateDialog() {
    if (!definition) return;
    setDuplicateDraft({
      code: suggestDuplicateCode(definition.code),
      name: `${definition.name} - Bản sao`.slice(0, 160),
    });
    setDuplicateErrors({});
    setDuplicateTouched({});
    setIsDuplicateDialogOpen(true);
  }

  async function duplicateDefinition() {
    if (!definition || isDuplicating) return;
    const code = duplicateDraft.code.trim().toUpperCase();
    const name = duplicateDraft.name.trim();
    const errors = validateDuplicateFields(duplicateDraft);
    setDuplicateTouched({ code: true, name: true });
    if (Object.keys(errors).length) {
      setDuplicateErrors(errors);
      window.requestAnimationFrame(() => {
        const target = errors.code ? duplicateCodeInputRef.current : duplicateNameInputRef.current;
        target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        target?.focus();
      });
      return;
    }

    setIsDuplicating(true);
    setDuplicateErrors({});
    try {
      const duplicated = await duplicateFormDefinition(definition.id, { code, name });
      setIsDuplicateDialogOpen(false);
      onNotify('Tạo bản sao biểu mẫu thành công.');
      onOpen(duplicated.id);
    } catch (error) {
      if (error instanceof ApiError && error.field === 'code') {
        setDuplicateErrors({ code: error.message });
      } else {
        onNotify(
          error instanceof Error ? error.message : 'Không thể tạo bản sao biểu mẫu.',
          'error',
        );
      }
    } finally {
      setIsDuplicating(false);
    }
  }

  async function removeDraft() {
    if (!definition || isDeleting) return;
    setIsDeleting(true);
    try {
      await deleteFormDefinition(definition.id);
      window.dispatchEvent(
        new CustomEvent('workflow:unsaved-change', { detail: false }),
      );
      onNotify('Xóa biểu mẫu nháp thành công.');
      onBack();
    } catch (error) {
      onNotify(
        error instanceof Error ? error.message : 'Không thể xóa biểu mẫu nháp.',
        'error',
      );
    } finally {
      setIsDeleting(false);
      setConfirmation(null);
    }
  }

  function navigate(target: () => void) {
    if (!isDirty) {
      target();
      return;
    }
    window.dispatchEvent(
      new CustomEvent('workflow:navigate-request', {
        detail: { onConfirm: target },
      }),
    );
  }

  function back() {
    navigate(onBack);
  }

  if (isLoading) return <LoadingState />;
  if (loadError) {
    return (
      <ErrorState
        onRetry={() => {
          setIsLoading(true);
          setLoadError(false);
          setReloadVersion((value) => value + 1);
        }}
      />
    );
  }

  const pageTitle = isNew
    ? 'Tạo biểu mẫu'
    : (definition?.name ?? 'Chi tiết biểu mẫu');


  return (
    <>
      <nav className="detail-breadcrumb" aria-label="Điều hướng biểu mẫu">
        <button
          className="breadcrumb-link"
          type="button"
          onClick={() => navigate(() => onNavigateCatalog())}
        >
          Quản lý biểu mẫu
        </button>
        <span aria-hidden="true">/</span>
        <strong>{pageTitle}</strong>
      </nav>

      <section className="department-detail-summary form-builder-detail-summary">
        <div className="department-detail-summary-main form-builder-summary-main">
          <h1>{pageTitle}{isEditable && isDirty ? ' (*)' : ''}</h1>
          <div className="form-builder-summary-badges">
            {definition && (
              <span className="form-builder-version-pill">
                Phiên bản {definition.version}
              </span>
            )}
            <DefinitionStatusBadge status={definition?.status ?? 'DRAFT'} />
          </div>
        </div>

        <div className="department-detail-actions">
          {isEditable ? (
            <>
              <button
                className="secondary-button compact-button"
                type="button"
                onClick={back}
                disabled={isSaving}
              >
                {isNew ? 'Hủy' : '← Quay lại'}
              </button>
              {!isNew &&
                definition &&
                (canCreate || (definition.status === 'DRAFT' && canDeleteDraft)) && (
                  <div className="user-action-menu" ref={moreMenuRef}>
                    <button
                      className="secondary-button compact-button form-builder-more-btn"
                      type="button"
                      aria-haspopup="menu"
                      aria-expanded={isMoreMenuOpen}
                      aria-label="Thao tác khác"
                      disabled={isSaving}
                      onClick={() => setIsMoreMenuOpen((open) => !open)}
                    >
                      ⋯
                    </button>
                    {isMoreMenuOpen && (
                      <div
                        className="user-action-menu-popover form-builder-more-popover"
                        role="menu"
                      >
                        {canCreate && (
                          <button
                            type="button"
                            role="menuitem"
                            disabled={isSaving || isDirty}
                            title={
                              isDirty
                                ? 'Hãy lưu thay đổi trước khi tạo bản sao.'
                                : undefined
                            }
                            onClick={() => {
                              setIsMoreMenuOpen(false);
                              openDuplicateDialog();
                            }}
                          >
                            Tạo bản sao
                          </button>
                        )}
                        {definition.status === 'DRAFT' && canDeleteDraft && (
                          <button
                            type="button"
                            role="menuitem"
                            className="is-danger"
                            disabled={isSaving}
                            onClick={() => {
                              setIsMoreMenuOpen(false);
                              setConfirmation('DELETE');
                            }}
                          >
                            Xóa bản nháp
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              <button
                className="secondary-button compact-button"
                type="button"
                disabled={isSaving || (!isNew && !isDirty)}
                onClick={() => void persistDraft('SAVE_ONLY')}
              >
                {savingMode === 'SAVE_ONLY' ? 'Đang lưu...' : 'Lưu'}
              </button>
              <button
                className="primary-button compact-button"
                type="button"
                disabled={isSaving}
                onClick={() => void persistDraft('SAVE_AND_CONFIGURE')}
              >
                {savingMode === 'SAVE_AND_CONFIGURE'
                  ? 'Đang lưu...'
                  : !isNew && !isDirty
                    ? 'Cấu hình quy trình'
                    : 'Lưu & cấu hình quy trình'}
              </button>
            </>
          ) : (
            <>
              <button
                className="secondary-button compact-button"
                type="button"
                onClick={back}
                disabled={isReverting || isCloning}
              >
                ← Quay lại
              </button>
              {definition && canCreate && (
                <div className="user-action-menu" ref={moreMenuRef}>
                  <button
                    className="secondary-button compact-button form-builder-more-btn"
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={isMoreMenuOpen}
                    aria-label="Thao tác khác"
                    disabled={isReverting || isCloning}
                    onClick={() => setIsMoreMenuOpen((open) => !open)}
                  >
                    ⋯
                  </button>
                  {isMoreMenuOpen && (
                    <div
                      className="user-action-menu-popover form-builder-more-popover"
                      role="menu"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        disabled={isReverting || isCloning}
                        onClick={() => {
                          setIsMoreMenuOpen(false);
                          openDuplicateDialog();
                        }}
                      >
                        Tạo bản sao
                      </button>
                    </div>
                  )}
                </div>
              )}
              {canRevertToDraft && (
                <button
                  className="secondary-button compact-button"
                  type="button"
                  onClick={() => setConfirmation('REVERT')}
                  disabled={isReverting || isCloning}
                >
                  Thu hồi về nháp để sửa
                </button>
              )}
              {!isDraft && canCreate && (
                <button
                  className="primary-button compact-button"
                  type="button"
                  onClick={() => setConfirmation('CLONE')}
                  disabled={isReverting || isCloning}
                >
                  Tạo phiên bản mới
                </button>
              )}
            </>
          )}
        </div>
      </section>

      {!isEditable && isDraft && (
        <div className="form-builder-readonly-notice" role="status">
          Bạn có thể xem cấu hình nhưng chưa được cấp quyền chỉnh sửa biểu mẫu.
        </div>
      )}
      {generalError && (
        <p className="form-builder-server-error" role="alert">
          {generalError}
        </p>
      )}

      <SurfaceCard className="form-builder-info-card form-builder-top-card" inert={isSaving} aria-busy={isSaving}>
        <div
          className={`form-builder-top-header form-builder-info-heading${isInfoCollapsed ? ' is-collapsed' : ''}`}
        >
          <div className="form-builder-info-title">
            <h2>Thông tin biểu mẫu</h2>
          </div>
          <button
            className="form-builder-info-toggle"
            type="button"
            aria-expanded={!isInfoCollapsed}
            aria-controls="form-builder-general-information"
            onClick={() => setIsInfoCollapsed((current) => !current)}
          >
            {isInfoCollapsed ? 'Mở rộng' : 'Thu gọn'}
            {isInfoCollapsed ? (
              <ChevronDown size={15} strokeWidth={1.8} aria-hidden="true" />
            ) : (
              <ChevronUp size={15} strokeWidth={1.8} aria-hidden="true" />
            )}
          </button>
        </div>

        {!isInfoCollapsed && (
          <div
            id="form-builder-general-information"
            className="form-builder-info-grid"
          >
            <label className="form-builder-top-field">
              <span className="required-field-label">Mã biểu mẫu</span>
              <UppercaseCodeInput
                data-form-property="code"
                placeholder="VD: DON_NGHI_PHEP"
                value={draft.code}
                disabled={!isEditable || isSaving}
                maxLength={80}
                aria-invalid={Boolean(codeError)}
                onValueChange={(value) => changeDraft({ code: value })}
                onBlur={() =>
                  setTouchedFields((current) => ({ ...current, code: true }))
                }
              />
              {codeError && <small className="field-error">{codeError}</small>}
            </label>

            <label className="form-builder-top-field">
              <span className="required-field-label">Tên biểu mẫu</span>
              <input
                data-form-property="name"
                placeholder="VD: Đơn xin nghỉ phép"
                value={draft.name}
                disabled={!isEditable || isSaving}
                maxLength={160}
                aria-invalid={Boolean(nameError)}
                onChange={(event) => changeDraft({ name: event.target.value })}
                onBlur={() =>
                  setTouchedFields((current) => ({ ...current, name: true }))
                }
              />
              {nameError && <small className="field-error">{nameError}</small>}
            </label>

            <div
              className="form-builder-top-field"
              data-form-property="groupId"
              tabIndex={-1}
              data-invalid={groupError ? 'true' : undefined}
            >
              <div className="form-builder-top-field-label-row">
                <span className="required-field-label">Nhóm biểu mẫu</span>
                {isEditable && canCreate && (
                  <button
                    className="text-action-button form-builder-quick-add-group"
                    type="button"
                    onClick={() => setIsManagingGroups(true)}
                  >
                    + Thêm nhóm
                  </button>
                )}
              </div>
              <FilterSelect
                ariaLabel="Nhóm biểu mẫu"
                placeholder="Chọn nhóm biểu mẫu"
                disabled={!isEditable || isSaving}
                invalid={Boolean(groupError)}
                menuPortal
                menuPlacement="auto"
                value={draft.groupId}
                options={formGroups
                  .filter(
                    (group) => group.isActive || group.id === draft.groupId,
                  )
                  .map((group) => ({ value: group.id, label: group.name }))}
                onChange={(value) => changeDraft({ groupId: value })}
                onBlur={() =>
                  setTouchedFields((current) => ({ ...current, groupId: true }))
                }
              />
              {groupError && <small className="field-error">{groupError}</small>}
            </div>

            <label className="form-builder-top-field form-builder-top-field-description">
              <span>Mô tả</span>
              <textarea
                ref={descriptionTextareaRef}
                placeholder="Mục đích hoặc phạm vi áp dụng của biểu mẫu"
                value={draft.description}
                disabled={!isEditable || isSaving}
                rows={2}
                maxLength={2000}
                onChange={(event) =>
                  changeDraft({ description: event.target.value })
                }
              />
            </label>
          </div>
        )}
      </SurfaceCard>

      <SurfaceCard className="form-builder-scope-card form-builder-top-card" inert={isSaving} aria-busy={isSaving}>
        <div
          className="form-builder-access-section"
          data-form-property="settings.accessScope"
          data-invalid={accessScopeError ? 'true' : undefined}
          tabIndex={-1}
        >
          <div
            className={`form-builder-top-header form-builder-scope-header${isAllScope || isScopeCollapsed ? ' is-compact' : ''}`}
          >
            <div className="form-builder-scope-title-wrap">
              <h2 className={!isAllScope ? 'required-field-label' : undefined}>
                Phạm vi sử dụng biểu mẫu
              </h2>
              <span
                className="form-builder-scope-badge"
                title={!isAllScope ? selectedScopeTooltip : undefined}
              >
                {selectedScopeSummary}
              </span>
              {!isAllScope &&
                isScopeCollapsed &&
                accessScopeError &&
                (effectiveSelectedRows.length === 0 || selectedPositionCodes.length === 0) && (
                <span className="form-builder-scope-collapsed-error" role="alert">
                  {accessScopeError}
                </span>
              )}
            </div>

            <div className="form-builder-scope-header-actions">
              <div
                className="form-builder-access-mode-group"
                role="radiogroup"
                aria-label="Phạm vi sử dụng biểu mẫu"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={isAllScope}
                  disabled={!isEditable || isSaving}
                  className={`form-builder-access-mode-btn${isAllScope ? ' is-active' : ''}`}
                  onClick={() => setAccessScopeMode('ALL')}
                >
                  Toàn công ty
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={!isAllScope}
                  disabled={!isEditable || isSaving}
                  className={`form-builder-access-mode-btn${!isAllScope ? ' is-active' : ''}`}
                  onClick={() => setAccessScopeMode('RESTRICTED')}
                >
                  Phạm vi cụ thể
                </button>
              </div>
              {!isAllScope && (
                <button
                  className="form-builder-info-toggle"
                  type="button"
                  aria-expanded={!isScopeCollapsed}
                  aria-controls="form-builder-scope-body"
                  onClick={() => setIsScopeCollapsed((current) => !current)}
                >
                  {isScopeCollapsed ? 'Mở rộng' : 'Thu gọn'}
                  {isScopeCollapsed ? (
                    <ChevronDown size={15} strokeWidth={1.8} aria-hidden="true" />
                  ) : (
                    <ChevronUp size={15} strokeWidth={1.8} aria-hidden="true" />
                  )}
                </button>
              )}
            </div>
          </div>

          {!isAllScope && !isScopeCollapsed && (
            <div id="form-builder-scope-body" className="form-builder-scope-body">
              <div className="form-builder-scope-columns">
                <div
                  className={`form-builder-scope-box${accessScopeError ? ' is-invalid' : ''}`}
                >
                  <div className="form-builder-scope-box-header">
                    <div className="form-builder-scope-box-title">
                      <span>Phòng ban</span>
                      {effectiveSelectedRows.length > 0 && (
                        <span className="form-builder-scope-tab-count">
                          {effectiveSelectedRows.length}
                        </span>
                      )}
                    </div>
                    {isEditable && effectiveSelectedRows.length > 0 && (
                      <button
                        type="button"
                        className="form-builder-scope-clear-btn"
                        onClick={clearAllowedDepartments}
                      >
                        Bỏ chọn tất cả
                      </button>
                    )}
                  </div>
                  <div className="form-builder-access-search">
                    <Search size={13} strokeWidth={1.9} aria-hidden="true" />
                    <input
                      type="text"
                      value={deptSearch}
                      disabled={!isEditable || isSaving}
                      placeholder="Tìm phòng ban, đơn vị..."
                      aria-label="Tìm phòng ban hoặc đơn vị"
                      onChange={(event) => setDeptSearch(event.target.value)}
                    />
                    {deptSearch && (
                      <button
                        type="button"
                        className="form-builder-access-search-clear"
                        aria-label="Xóa tìm kiếm phòng ban"
                        onClick={() => setDeptSearch('')}
                      >
                        ×
                      </button>
                    )}
                  </div>
                  <div className="form-builder-access-checklist">
                    {referenceData.departments.length === 0 ? (
                      <p className="form-builder-access-empty">
                        Chưa có danh sách đơn vị.
                      </p>
                    ) : visibleDepartments.length === 0 ? (
                      <p className="form-builder-access-empty">
                        Không tìm thấy đơn vị phù hợp.
                      </p>
                    ) : (
                      visibleDepartments.map(
                        ({ department, depth, parentTrail }) => {
                          const checkState = departmentCheckStateMap.get(
                            department.id,
                          ) ?? { checked: false, indeterminate: false };
                          const hasChildren =
                            (departmentHierarchy.childrenByParent.get(department.id)
                              ?.length ?? 0) > 0;
                          const isBranchCollapsed = collapsedScopeIds.has(department.id);
                          const typeLabel = unitTypeLabel(department.unitType);
                          return (
                            <label
                              key={department.id}
                              className={`form-builder-access-option${checkState.checked ? ' is-selected' : ''}${!isEditable ? ' is-disabled' : ''}`}
                              title={
                                parentTrail
                                  ? `${department.name} (${parentTrail})`
                                  : department.name
                              }
                            >
                              {!normalizedDeptSearch && depth > 0 && (
                                <span
                                  className="form-builder-access-guides"
                                  aria-hidden="true"
                                >
                                  {Array.from({ length: depth }).map(
                                    (_, guideIdx) => (
                                      <span
                                        key={guideIdx}
                                        className="form-builder-access-guide"
                                      />
                                    ),
                                  )}
                                </span>
                              )}
                              {!normalizedDeptSearch &&
                                (hasChildren ? (
                                  <button
                                    type="button"
                                    className="form-builder-access-tree-toggle"
                                    aria-label={
                                      isBranchCollapsed
                                        ? `Mở rộng ${department.name}`
                                        : `Thu gọn ${department.name}`
                                    }
                                    onClick={(event) => {
                                      event.preventDefault();
                                      event.stopPropagation();
                                      toggleScopeNodeCollapse(department.id);
                                    }}
                                  >
                                    {isBranchCollapsed ? (
                                      <ChevronRight size={13} strokeWidth={2.2} aria-hidden="true" />
                                    ) : (
                                      <ChevronDown size={13} strokeWidth={2.2} aria-hidden="true" />
                                    )}
                                  </button>
                                ) : (
                                  <span
                                    className="form-builder-access-tree-spacer"
                                    aria-hidden="true"
                                  />
                                ))}
                              <ScopeTreeCheckbox
                                checked={checkState.checked}
                                indeterminate={checkState.indeterminate}
                                disabled={!isEditable || isSaving}
                                onChange={() =>
                                  toggleAllowedDepartmentId(department.id)
                                }
                              />
                              <span className="form-builder-access-option-label">
                                <span className="form-builder-access-option-name">
                                  {department.name}
                                </span>
                                {typeLabel && (
                                  <span className="form-builder-access-unit-type">
                                    {typeLabel}
                                  </span>
                                )}
                                {normalizedDeptSearch && parentTrail && (
                                  <small className="form-builder-access-parent-hint">
                                    ({parentTrail})
                                  </small>
                                )}
                              </span>
                            </label>
                          );
                        },
                      )
                    )}
                  </div>
                </div>

                <div
                  className={`form-builder-scope-box${accessScopeError ? ' is-invalid' : ''}`}
                >
                  <div className="form-builder-scope-box-header">
                    <div className="form-builder-scope-box-title">
                      <span>Chức danh</span>
                      {selectedPositionCodes.length > 0 && (
                        <span className="form-builder-scope-tab-count">
                          {selectedPositionCodes.length}
                        </span>
                      )}
                    </div>
                    {isEditable && visiblePositions.length > 0 && (
                      <div className="form-builder-scope-box-actions">
                        {!allVisiblePositionsSelected && (
                          <button
                            type="button"
                            className="form-builder-scope-clear-btn is-select-all"
                            onClick={selectAllVisiblePositions}
                          >
                            Chọn tất cả
                          </button>
                        )}
                        {someVisiblePositionsSelected && (
                          <button
                            type="button"
                            className="form-builder-scope-clear-btn"
                            onClick={clearVisiblePositions}
                          >
                            Bỏ chọn tất cả
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="form-builder-access-search">
                    <Search size={13} strokeWidth={1.9} aria-hidden="true" />
                    <input
                      type="text"
                      value={posSearch}
                      disabled={!isEditable || effectiveSelectedRows.length === 0}
                      placeholder="Tìm chức danh..."
                      aria-label="Tìm chức danh"
                      onChange={(event) => setPosSearch(event.target.value)}
                    />
                    {posSearch && (
                      <button
                        type="button"
                        className="form-builder-access-search-clear"
                        aria-label="Xóa tìm kiếm chức danh"
                        onClick={() => setPosSearch('')}
                      >
                        ×
                      </button>
                    )}
                  </div>
                  <div className="form-builder-access-checklist">
                    {effectiveSelectedRows.length === 0 ? (
                      <p className="form-builder-access-empty">
                        Vui lòng chọn ít nhất một phòng ban ở cột bên trái để hiển thị chức danh tương ứng.
                      </p>
                    ) : availablePositions.length === 0 ? (
                      <p className="form-builder-access-empty">
                        Các phòng ban đã chọn chưa gán chức danh nào.
                      </p>
                    ) : visiblePositions.length === 0 ? (
                      <p className="form-builder-access-empty">
                        Không tìm thấy chức danh phù hợp.
                      </p>
                    ) : (
                      visiblePositions.map((position) => {
                        const checked = selectedPositionSet.has(position.code);
                        return (
                          <label
                            key={position.code}
                            className={`form-builder-access-option${checked ? ' is-selected' : ''}${!isEditable ? ' is-disabled' : ''}`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={!isEditable || isSaving}
                              onChange={() => toggleAllowedPositionCode(position.code)}
                            />
                            <span className="form-builder-access-option-label">
                              <span className="form-builder-access-option-name">
                                {position.name}
                              </span>
                            </span>
                          </label>
                        );
                      })
                    )}
                  </div>
                </div>
              </div>

              {accessScopeError && (
                <small className="field-error form-builder-access-error" role="alert">
                  {accessScopeError}
                </small>
              )}
            </div>
          )}
        </div>
      </SurfaceCard>

      <SurfaceCard className="form-builder-editor-card form-builder-top-card" inert={isSaving} aria-busy={isSaving}>
        <div className="form-builder-top-header form-builder-view-header">
          <div
            className="form-builder-view-switch"
            role="tablist"
            aria-label="Chế độ thiết kế biểu mẫu"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'DESIGN'}
              className={tab === 'DESIGN' ? 'is-active' : ''}
              onClick={() => setTab('DESIGN')}
            >
              <SlidersHorizontal size={13} strokeWidth={2} aria-hidden="true" />
              <span>Thiết kế bố cục</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'PREVIEW'}
              className={tab === 'PREVIEW' ? 'is-active' : ''}
              onClick={() => setTab('PREVIEW')}
            >
              <Eye size={13} strokeWidth={2} aria-hidden="true" />
              <span>Xem trước phiếu</span>
            </button>
          </div>
        </div>

        {tab === 'PREVIEW' ? (
          <FormBuilderRequestPreview
            formDefinition={previewDefinition}
            createdAt={previewCreatedAt}
            currentUser={currentUser}
          />
        ) : (
          <div className="form-builder-editor-layout">
            <aside
              className="form-builder-palette"
              aria-label="Thư viện loại trường"
            >
              <div className="form-builder-palette-pane">
                <div className="form-builder-pane-heading is-compact">
                  <div>
                    <h2>Loại trường</h2>
                  </div>
                </div>
                <div className="form-builder-palette-body">
                  <div className="form-builder-palette-group is-standard-fields">
                    <span className="form-builder-palette-group-title">
                      Trường dữ liệu chuẩn
                    </span>
                    <div className="form-builder-field-types">
                      {paletteFieldTypes.map((type) => {
                        const FieldIcon = fieldTypeIcons[type];
                        return (
                          <button
                            type="button"
                            key={type}
                            disabled={!isEditable || isSaving}
                            draggable={isEditable}
                            title="Bấm để thêm hoặc kéo thả vào vị trí trên phiếu"
                            onDragStart={(event) =>
                              beginDrag(event, {
                                kind: 'PALETTE_TYPE',
                                fieldType: type,
                              })
                            }
                            onDragEnd={clearDragState}
                            onClick={() => addField(type)}
                          >
                            <span
                              className="form-builder-type-icon"
                              aria-hidden="true"
                            >
                              <FieldIcon size={15} strokeWidth={1.9} />
                            </span>
                            <strong>{fieldLabels[type]}</strong>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="form-builder-palette-group is-autofill-fields">
                    <span className="form-builder-palette-group-title">
                      Thông tin tự động điền
                    </span>
                    <div className="form-builder-field-types form-builder-autofill-types">
                      {requesterFieldPresets.map((preset) => (
                        <button
                          type="button"
                          key={preset.presetKey}
                          disabled={!isEditable || isSaving}
                          draggable={isEditable}
                          title="Bấm để thêm hoặc kéo thả trường tự động điền vào phiếu"
                          onDragStart={(event) =>
                            beginDrag(event, {
                              kind: 'PALETTE_PRESET',
                              presetKey: preset.presetKey,
                            })
                          }
                          onDragEnd={clearDragState}
                          onClick={() => addPresetField(preset.presetKey)}
                        >
                          <span className="form-builder-type-icon" aria-hidden="true">
                            <UserCheck size={15} strokeWidth={1.9} />
                          </span>
                          <strong>{preset.label}</strong>
                          <small>Tự động điền</small>
                        </button>
                      ))}
                    </div>
                  </div>

                </div>
              </div>
            </aside>

            <main className="form-builder-canvas">
              <div className="form-builder-pane-heading is-compact">
                <h2>Bố cục biểu mẫu</h2>
              </div>

              <div className="form-builder-canvas-content" ref={canvasContentRef}>
                <div
                  className="form-builder-sheet"
                  ref={sheetRef}
                  onDragOver={(event) => {
                    const activeSource = dragSourceRef.current ?? dragSource;
                    if (!isEditable || isSaving || !activeSource) return;
                    event.preventDefault();
                    event.dataTransfer.dropEffect =
                      activeSource?.kind === 'CANVAS_FIELD' ? 'move' : 'copy';
                    if (activeSource.kind === 'CANVAS_FIELD') {
                      const lastRow = fieldRows[fieldRows.length - 1];
                      if (
                        lastRow &&
                        lastRow.indices.length === 1 &&
                        lastRow.indices[0] === activeSource.index &&
                        readFieldColumnSpan(
                          draft.fields[activeSource.index],
                        ) === 12
                      ) {
                        if (dropIndicator !== null) setDropIndicator(null);
                        return;
                      }
                    }
                    if (dropIndicator?.kind !== 'SHEET_END') {
                      setDropIndicator({ kind: 'SHEET_END' });
                    }
                  }}
                  onDragLeave={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                      setDropIndicator(null);
                    }
                  }}
                  onDrop={(event) => commitDrop(event, { kind: 'SHEET_END' })}
                >
                  <header className="form-builder-sheet-title">
                    <h3>{draft.name.trim() || 'Biểu mẫu chưa đặt tên'}</h3>
                  </header>
                  {!draft.fields.length ? (
                    <button
                      className="form-builder-empty-canvas"
                      type="button"
                      disabled={!isEditable || isSaving}
                      onClick={() => addField('TEXT')}
                    >
                      Biểu mẫu chưa có trường dữ liệu. Kéo trường từ cột bên trái thả vào đây hoặc bấm để thêm.
                    </button>
                  ) : (
                    <div className="form-builder-canvas-list">
                      {draft.fields.map((field, index) => {
                        const fieldIssues = displayedIssues.filter((issue) =>
                          issue.path.startsWith(`fields.${index}.`),
                        );
                        const fieldHasIssue = fieldIssues.length > 0;
                        const span = readFieldColumnSpan(field);
                        const startsNewRow = readFieldNewRow(field);
                        const SpanIcon = spanIcons[span];
                        const isSelected = selectedIndex === index;
                        const isDraggingThis =
                          dragSource?.kind === 'CANVAS_FIELD' &&
                          dragSource.index === index;
                        const style = {
                          gridColumn: startsNewRow
                            ? `1 / span ${span}`
                            : `span ${span}`,
                        } satisfies CSSProperties;
                        const cardClasses = [
                          'form-builder-canvas-field',
                          isSelected ? 'is-selected' : '',
                          fieldHasIssue ? 'has-error' : '',
                          isDraggingThis ? 'is-dragging' : '',
                        ]
                          .filter(Boolean)
                          .join(' ');

                        return (
                          <article
                            className={cardClasses}
                            key={`${index}-${field.key}`}
                            data-field-index={index}
                            style={style}
                            draggable={isEditable}
                            onDragStart={(event) =>
                              beginDrag(event, {
                                kind: 'CANVAS_FIELD',
                                index,
                              })
                            }
                            onDragOver={(event) => {
                              const activeSource =
                                dragSourceRef.current ?? dragSource;
                              if (!isEditable || isSaving || !activeSource) return;
                              event.preventDefault();
                              event.stopPropagation();
                              event.dataTransfer.dropEffect =
                                activeSource?.kind === 'CANVAS_FIELD'
                                  ? 'move'
                                  : 'copy';
                              const rect =
                                event.currentTarget.getBoundingClientRect();
                              const nextIndicator = resolveFieldHoverIndicator(
                                event.clientX,
                                event.clientY,
                                rect,
                                fieldRows,
                                draft.fields,
                                index,
                                activeSource,
                              );
                              if (!nextIndicator) {
                                if (dropIndicator !== null)
                                  setDropIndicator(null);
                                return;
                              }
                              if (
                                dropIndicator?.kind !== 'FIELD' ||
                                dropIndicator.index !== nextIndicator.index ||
                                dropIndicator.rowIndex !==
                                  nextIndicator.rowIndex ||
                                dropIndicator.placement !==
                                  nextIndicator.placement
                              ) {
                                setDropIndicator(nextIndicator);
                              }
                            }}
                            onDrop={(event) => {
                              const activeSource =
                                dragSourceRef.current ??
                                dragSource ??
                                parseDragSource(
                                  event.dataTransfer.getData(
                                    'application/x-workflow-form-builder',
                                  ) || event.dataTransfer.getData('text/plain'),
                                );
                              const rect =
                                event.currentTarget.getBoundingClientRect();
                              const resolvedIndicator =
                                resolveFieldHoverIndicator(
                                  event.clientX,
                                  event.clientY,
                                  rect,
                                  fieldRows,
                                  draft.fields,
                                  index,
                                  activeSource,
                                );
                              if (!resolvedIndicator) {
                                event.preventDefault();
                                event.stopPropagation();
                                clearDragState();
                                return;
                              }
                              commitDrop(event, {
                                kind: 'FIELD',
                                index: resolvedIndicator.index,
                                placement: resolvedIndicator.placement,
                              });
                            }}
                            onDragEnd={clearDragState}
                            onClick={() => setSelectedIndex(index)}
                          >
                            <div className="form-builder-field-floating-actions">
                              {isEditable && (
                                <span
                                  className="form-builder-drag-handle"
                                  title="Kéo để di chuyển vị trí trường"
                                  aria-hidden="true"
                                >
                                  <GripVertical size={13} strokeWidth={2} />
                                </span>
                              )}
                              {field.type !== 'SECTION' &&
                                (isEditable && field.type !== 'TABLE' ? (
                                  <button
                                    className={`form-builder-span-toggle${span < 12 ? ' is-compact' : ''}`}
                                    type="button"
                                    draggable={false}
                                    title={
                                      span === 12
                                        ? 'Chuyển sang 1/2 hàng (2 cột)'
                                        : 'Chuyển sang toàn hàng (1 cột)'
                                    }
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      toggleFieldWidth(index);
                                    }}
                                  >
                                    <SpanIcon
                                      size={12}
                                      strokeWidth={2}
                                      aria-hidden="true"
                                    />
                                    <span>{spanShortLabels[span]}</span>
                                  </button>
                                ) : (
                                  <span className="form-builder-span-badge">
                                    <SpanIcon
                                      size={12}
                                      strokeWidth={2}
                                      aria-hidden="true"
                                    />
                                    <span>{spanShortLabels[span]}</span>
                                  </span>
                                ))}
                              {isEditable && (
                                <>
                                  <button
                                    className="icon-action"
                                    type="button"
                                    draggable={false}
                                    title="Di chuyển lên"
                                    aria-label="Di chuyển trường lên"
                                    disabled={index === 0}
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      moveField(index, -1);
                                    }}
                                  >
                                    <ArrowUp
                                      size={13}
                                      strokeWidth={2}
                                      aria-hidden="true"
                                    />
                                  </button>
                                  <button
                                    className="icon-action"
                                    type="button"
                                    draggable={false}
                                    title="Di chuyển xuống"
                                    aria-label="Di chuyển trường xuống"
                                    disabled={index === draft.fields.length - 1}
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      moveField(index, 1);
                                    }}
                                  >
                                    <ArrowDown
                                      size={13}
                                      strokeWidth={2}
                                      aria-hidden="true"
                                    />
                                  </button>
                                  {!isSystemRequestField(field) && (
                                    <>
                                      <button
                                        className="icon-action"
                                        type="button"
                                        draggable={false}
                                        title="Sao chép trường"
                                        aria-label="Sao chép trường"
                                        onClick={(event) => {
                                          event.stopPropagation();
                                          duplicateField(index);
                                        }}
                                      >
                                        <Copy size={13} strokeWidth={2} aria-hidden="true" />
                                      </button>
                                      <button
                                        className="icon-action danger-icon-action"
                                        type="button"
                                        draggable={false}
                                        title="Xóa trường"
                                        aria-label="Xóa trường"
                                        onClick={(event) => {
                                          event.stopPropagation();
                                          deleteField(index);
                                        }}
                                      >
                                        <Trash2 size={13} strokeWidth={2} aria-hidden="true" />
                                      </button>
                                    </>
                                  )}
                                </>
                              )}
                            </div>

                            <div
                              className={`form-builder-field-preview-trigger${field.type === 'SECTION' ? ' form-section-heading' : ''}`}
                              role="button"
                              tabIndex={0}
                              onClick={() => setSelectedIndex(index)}
                              onKeyDown={(event) => {
                                if (
                                  event.key === 'Enter' ||
                                  event.key === ' '
                                ) {
                                  event.preventDefault();
                                  setSelectedIndex(index);
                                }
                              }}
                            >
                              <span className="form-builder-mock-label-row">
                                <span
                                  className={`form-builder-mock-label${field.type === 'SECTION' ? ' form-section-title' : ''}`}
                                  title={
                                    isEditable && !isSystemRequestField(field)
                                      ? 'Nhấp đúp để sửa nhanh tiêu đề'
                                      : undefined
                                  }
                                  onDoubleClick={(event) => {
                                    if (!isEditable || isSystemRequestField(field)) return;
                                    event.stopPropagation();
                                    setSelectedIndex(index);
                                    setInlineEditingIndex(index);
                                  }}
                                >
                                  {inlineEditingIndex === index ? (
                                    <input
                                      className="form-builder-inline-label-input"
                                      autoFocus
                                      value={field.label}
                                      maxLength={160}
                                      aria-label="Sửa nhanh nhãn hiển thị"
                                      draggable={false}
                                      onClick={(event) =>
                                        event.stopPropagation()
                                      }
                                      onChange={(event) =>
                                        updateField(index, {
                                          ...field,
                                          label: event.target.value,
                                        })
                                      }
                                      onBlur={(event) => {
                                        updateField(
                                          index,
                                          updateFieldLabelAndGeneratedKey(
                                            field,
                                            event.currentTarget.value,
                                            draft.fields,
                                            index,
                                          ),
                                        );
                                        setInlineEditingIndex(null);
                                      }}
                                      onKeyDown={(event) => {
                                        if (
                                          event.key === 'Enter' ||
                                          event.key === 'Escape'
                                        ) {
                                          event.preventDefault();
                                          event.currentTarget.blur();
                                        }
                                      }}
                                    />
                                  ) : (
                                    <>
                                      {field.label || 'Chưa đặt nhãn'}
                                      {field.required && !field.autoFill?.readOnly && !field.formula?.trim() && (
                                        <b aria-label="Bắt buộc"> *</b>
                                      )}
                                    </>
                                  )}
                                </span>
                              </span>

                              <CanvasFieldPreview field={field} />
                            </div>

                            {fieldHasIssue && (
                              <p className="field-error">
                                {fieldIssues[0]?.message}
                              </p>
                            )}
                          </article>
                        );
                      })}
                    </div>
                  )}
                  {dropIndicator && (
                    <div
                      ref={dropLineRef}
                      className="form-builder-drop-indicator"
                      aria-hidden="true"
                    />
                  )}
                  <canvas
                    ref={emptyDragImageRef}
                    className="form-builder-empty-drag-image"
                    width={1}
                    height={1}
                    aria-hidden="true"
                  />
                  {dragSource && createPortal(
                    <div
                      ref={dragPreviewRef}
                      className="form-builder-drag-preview"
                      aria-hidden="true"
                    >
                      {dragSourceLabel(dragSource, draft.fields)}
                    </div>,
                    document.body,
                  )}
                </div>

                {displayedIssues.find((issue) => issue.path === 'fields') && (
                  <p className="field-error form-builder-fields-error">
                    {
                      displayedIssues.find((issue) => issue.path === 'fields')
                        ?.message
                    }
                  </p>
                )}
              </div>
            </main>

            <aside className="form-builder-properties" aria-label="Thuộc tính trường">
              <div className="form-builder-properties-pane">
                <div className="form-builder-pane-heading is-compact">
                  <div className="form-builder-inspector-heading-title">
                    <h2>Thuộc tính trường</h2>
                  </div>
                  {selectedField && isSystemRequestField(selectedField) && (
                    <span className="form-builder-system-badge">Hệ thống</span>
                  )}
                </div>

                {selectedField && selectedIndex !== null ? (
                  <FormFieldProperties
                    field={selectedField}
                    fieldIndex={selectedIndex}
                    allFields={draft.fields}
                    issues={propertyIssues}
                    disabled={!isEditable || isSaving}
                    systemField={isSystemRequestField(selectedField)}
                    numericDisplayRevision={numericDisplayRevision}
                    onChange={(field) => updateField(selectedIndex, field)}
                  />
                ) : (
                  <div className="form-builder-no-field-selected">
                    Chọn một trường trên bố cục hoặc thêm trường mới từ cột bên
                    trái để cấu hình thuộc tính.
                  </div>
                )}
              </div>
            </aside>
          </div>
        )}
      </SurfaceCard>

      {definition && <DefinitionChangeHistory key={definition.id} resourceType="FORM_DEFINITION" resourceId={definition.id} resourceName={definition.name} currentUserId={currentUser?.id} refreshKey={definition.updatedAt} />}

      {confirmation === 'DELETE' && (
        <ConfirmDialog
          title="Xóa biểu mẫu nháp"
          description="Bạn có chắc chắn muốn xóa biểu mẫu nháp này?"
          confirmLabel="Xóa"
          tone="danger"
          onCancel={() => setConfirmation(null)}
          onConfirm={() => void removeDraft()}
          isConfirming={isDeleting}
          confirmingLabel="Đang xóa..."
          compact
        />
      )}
      {confirmation === 'CLONE' && (
        <ConfirmDialog
          title="Tạo phiên bản mới?"
          description={`Hệ thống sẽ giữ nguyên phiên bản ${definition?.version} và sao chép cả Biểu mẫu lẫn Quy trình liên kết sang cặp bản nháp mới (Form + Quy trình) để chỉnh sửa.`}
          confirmLabel="Tạo phiên bản mới"
          onCancel={() => setConfirmation(null)}
          onConfirm={() => void cloneVersion()}
          isConfirming={isCloning}
          confirmingLabel="Đang tạo..."
        />
      )}
      {confirmation === 'REVERT' && (
        <ConfirmDialog
          title="Thu hồi về nháp để sửa?"
          description={`Biểu mẫu v${definition?.version} (và quy trình liên kết) sẽ chuyển về trạng thái Nháp. Trong lúc chỉnh sửa, nhân viên sẽ tạm thời không thấy biểu mẫu này để tạo phiếu cho tới khi bạn công bố lại.`}
          confirmLabel="Thu hồi về nháp"
          onCancel={() => {
            if (!isReverting) setConfirmation(null);
          }}
          onConfirm={() => void revertToDraft()}
          isConfirming={isReverting}
          confirmingLabel="Đang thu hồi..."
        />
      )}
      {isDuplicateDialogOpen && (
        <ConfirmDialog
          title="Tạo bản sao biểu mẫu"
          description="Bản sao sẽ giữ nguyên bố cục và cấu hình trường, đồng thời được tạo thành một biểu mẫu nháp độc lập."
          confirmLabel="Tạo bản sao"
          onCancel={() => {
            if (!isDuplicating) setIsDuplicateDialogOpen(false);
          }}
          onConfirm={() => void duplicateDefinition()}
          isConfirming={isDuplicating}
          confirmingLabel="Đang tạo..."
        >
          <div className="form-builder-duplicate-fields">
            <label className="form-builder-top-field">
              <span className="required-field-label">Mã biểu mẫu mới</span>
              <UppercaseCodeInput
                ref={duplicateCodeInputRef}
                value={duplicateDraft.code}
                maxLength={80}
                aria-invalid={Boolean(duplicateErrors.code)}
                onValueChange={(code) => {
                  const nextDraft = {
                    ...duplicateDraft,
                    code,
                  };
                  setDuplicateDraft(nextDraft);
                  if (duplicateTouched.code || duplicateErrors.code) {
                    setDuplicateErrors((current) => ({
                      ...current,
                      code: validateDuplicateFields(nextDraft).code,
                    }));
                  }
                }}
                onBlur={() => {
                  setDuplicateTouched((current) => ({ ...current, code: true }));
                  setDuplicateErrors((current) => ({
                    ...current,
                    code: validateDuplicateFields(duplicateDraft).code,
                  }));
                }}
              />
              {duplicateErrors.code && <small className="field-error">{duplicateErrors.code}</small>}
            </label>
            <label className="form-builder-top-field">
              <span className="required-field-label">Tên biểu mẫu mới</span>
              <input
                ref={duplicateNameInputRef}
                value={duplicateDraft.name}
                maxLength={160}
                aria-invalid={Boolean(duplicateErrors.name)}
                onChange={(event) => {
                  const nextDraft = { ...duplicateDraft, name: event.target.value };
                  setDuplicateDraft(nextDraft);
                  if (duplicateTouched.name || duplicateErrors.name) {
                    setDuplicateErrors((current) => ({
                      ...current,
                      name: validateDuplicateFields(nextDraft).name,
                    }));
                  }
                }}
                onBlur={() => {
                  setDuplicateTouched((current) => ({ ...current, name: true }));
                  setDuplicateErrors((current) => ({
                    ...current,
                    name: validateDuplicateFields(duplicateDraft).name,
                  }));
                }}
              />
              {duplicateErrors.name && <small className="field-error">{duplicateErrors.name}</small>}
            </label>
          </div>
        </ConfirmDialog>
      )}
      {isManagingGroups && (
        <FormGroupFormModal
          onClose={() => setIsManagingGroups(false)}
          onSaved={async (createdGroup) => {
            setFormGroups((current) => (
              current.some((item) => item.id === createdGroup.id)
                ? current.map((item) => (item.id === createdGroup.id ? createdGroup : item))
                : [...current, createdGroup]
            ));
            changeDraft({ groupId: createdGroup.id });
            setIsManagingGroups(false);
            try {
              const nextGroups = await listFormGroups();
              setFormGroups(nextGroups);
            } catch {
              // Keep optimistic created group in dropdown if refresh fails
            }
          }}
          onNotify={onNotify}
        />
      )}
    </>
  );
}

function suggestDuplicateCode(code: string): string {
  return `${code.slice(0, 75)}_COPY`;
}

function canvasPreviewPlaceholder(field: FormField): string {
  if (field.formula?.trim()) return 'Tự động tính theo công thức';
  switch (field.autoFill?.source) {
    case 'REQUEST_CODE':
      return 'Cấp mã tự động';
    case 'REQUEST_STATUS':
      return 'Tự động cập nhật';
    case 'REQUEST_SUBMISSION_DATE':
      return 'Tự cập nhật ngày gửi lần đầu';
    case 'CURRENT_DATE':
      return 'Tự điền ngày hiện tại';
    default:
      if (field.autoFill?.source) {
        return 'Tự điền từ hồ sơ';
      }
      return defaultFieldPlaceholder(field.type) ?? '';
  }
}

function CanvasFieldPreview({ field }: { field: FormField }) {
  const isFormulaLocked = Boolean(field.formula?.trim());
  const isReadonlyLocked = Boolean(field.autoFill?.readOnly || isFormulaLocked);
  const placeholder = canvasPreviewPlaceholder(field);
  const mockInputClass = `form-builder-mock-input${
    isReadonlyLocked ? ' is-readonly' : ''
  }`;
  const mockTextareaClass = `form-builder-mock-textarea${
    field.autoFill?.readOnly ? ' is-readonly' : ''
  }`;

  switch (field.type) {
    case 'SECTION':
      return null;
    case 'TEXT':
      return (
        <span className={mockInputClass} aria-hidden="true">
          <span>{placeholder}</span>
          {field.autoFill?.readOnly && <Lock size={13} strokeWidth={1.8} />}
        </span>
      );
    case 'EMAIL':
      return (
        <span className={mockInputClass} aria-hidden="true">
          <span>{placeholder}</span>
          {field.autoFill?.readOnly ? (
            <Lock size={13} strokeWidth={1.8} />
          ) : (
            <Mail size={14} strokeWidth={1.8} />
          )}
        </span>
      );
    case 'PHONE':
      return (
        <span className={mockInputClass} aria-hidden="true">
          <span>{placeholder}</span>
          {field.autoFill?.readOnly ? (
            <Lock size={13} strokeWidth={1.8} />
          ) : (
            <Phone size={14} strokeWidth={1.8} />
          )}
        </span>
      );
    case 'NUMBER':
      return (
        <span className={mockInputClass} aria-hidden="true">
          <span>{placeholder}</span>
          {isReadonlyLocked && <Lock size={13} strokeWidth={1.8} />}
        </span>
      );
    case 'CURRENCY':
      return (
        <span className={mockInputClass} aria-hidden="true">
          <span>{placeholder}</span>
          {(!hasCurrencyUnit(field.label) || isReadonlyLocked) && (
            <em className="form-builder-mock-suffix">
              {[!hasCurrencyUnit(field.label) ? currencyUnit : '', isReadonlyLocked ? 'Khóa' : ''].filter(Boolean).join(' · ')}
            </em>
          )}
        </span>
      );
    case 'TEXTAREA':
      return (
        <span className={mockTextareaClass} aria-hidden="true">
          <span>{placeholder}</span>
        </span>
      );
    case 'DATE':
      return (
        <span className={mockInputClass} aria-hidden="true">
          <span>{placeholder}</span>
          <Calendar size={14} strokeWidth={1.8} />
        </span>
      );
    case 'DATETIME':
      return (
        <span className={mockInputClass} aria-hidden="true">
          <span>{placeholder}</span>
          <CalendarClock size={14} strokeWidth={1.8} />
        </span>
      );
    case 'SELECT':
      return (
        <span className="form-builder-mock-input" aria-hidden="true">
          <span>{placeholder}</span>
          <ChevronDown size={15} strokeWidth={1.8} />
        </span>
      );
    case 'MULTI_SELECT':
      return (
        <span className="form-builder-mock-input" aria-hidden="true">
          <span>{placeholder}</span>
          <ChevronDown size={15} strokeWidth={1.8} />
        </span>
      );
    case 'RADIO':
    case 'CHECKBOX': {
      const activeOptions = (field.options ?? []).filter(
        (option) => option.isActive !== false,
      );
      const previewOptions = activeOptions.length
        ? activeOptions
        : [{ value: 'OPTION_1', label: 'Lựa chọn 1' }];
      return (
        <span className="form-builder-mock-option-group" aria-hidden="true">
          {previewOptions.map((option, optionIndex) => (
            <span
              className="form-builder-mock-option"
              key={`${option.value}-${optionIndex}`}
            >
              <span
                className={
                  field.type === 'RADIO'
                    ? 'form-builder-mock-radio-dot'
                    : 'form-builder-mock-check-box'
                }
              />
              <span>
                {option.label || option.value || `Lựa chọn ${optionIndex + 1}`}
              </span>
            </span>
          ))}
        </span>
      );
    }
    case 'BOOLEAN':
      return (
        <span className="form-builder-mock-boolean" aria-hidden="true">
          <span className="form-builder-mock-switch" />
          <span>Không</span>
        </span>
      );
    case 'FILE':
      return (
        <span className="form-builder-mock-file" aria-hidden="true">
          <Paperclip size={15} strokeWidth={1.8} />
          <span>{placeholder}</span>
          {field.fileConfig && (
            <small>
              {field.fileConfig.multiple
                ? `Tối đa ${field.fileConfig.maxFiles} tệp`
                : '1 tệp'}
            </small>
          )}
        </span>
      );
    case 'TABLE': {
      const columns = field.tableConfig?.columns ?? [];
      return (
        <span className="form-builder-mock-table-wrap" aria-hidden="true">
          <span className="form-builder-mock-table-grid">
            <span className="form-builder-mock-table-head">
              {columns.map((column, columnIndex) => (
                <span key={`${column.key}-${columnIndex}`} title={column.label || `Cột ${columnIndex + 1}`}>
                  {column.label || `Cột ${columnIndex + 1}`}
                  {column.required ? <b> *</b> : null}
                </span>
              ))}
            </span>
            <span className="form-builder-mock-table-row">
              {columns.map((column, columnIndex) => (
                <span key={`${column.key}-${columnIndex}`}>
                  <span className="form-builder-mock-table-cell" />
                </span>
              ))}
            </span>
          </span>
        </span>
      );
    }
  }
}

function resolveDraggedFieldType(
  source: DragSource | null,
  fields: readonly FormField[],
): FormFieldType {
  if (!source) return 'TEXT';
  if (source.kind === 'PALETTE_TYPE') return source.fieldType;
  if (source.kind === 'PALETTE_PRESET') {
    return requesterFieldPresets.find((preset) => preset.presetKey === source.presetKey)?.type ?? 'TEXT';
  }
  return fields[source.index]?.type ?? 'TEXT';
}

function dragSourceLabel(source: DragSource, fields: readonly FormField[]): string {
  if (source.kind === 'CANVAS_FIELD') return fields[source.index]?.label || 'Chưa đặt nhãn';
  if (source.kind === 'PALETTE_PRESET') {
    return requesterFieldPresets.find((preset) => preset.presetKey === source.presetKey)?.label ?? '';
  }
  return fieldLabels[source.fieldType];
}

function positionDragPreview(preview: HTMLElement | null, { x, y }: { x: number; y: number }) {
  if (!preview) return;
  const left = Math.max(0, Math.min(x + 12, window.innerWidth - preview.offsetWidth - 4));
  const top = y + 12 + preview.offsetHeight <= window.innerHeight
    ? y + 12
    : Math.max(0, y - preview.offsetHeight - 12);
  preview.style.transform = `translate3d(${left}px, ${top}px, 0)`;
}

function dropLineBounds(
  sheet: HTMLElement,
  indicator: DropIndicator,
  rows: readonly FieldGridRow[],
): DOMRect | null {
  const list = sheet.querySelector('.form-builder-canvas-list');
  if (indicator.kind === 'SHEET_END') {
    const anchor = list ?? sheet.querySelector('.form-builder-empty-canvas');
    if (!anchor) return null;
    const rect = anchor.getBoundingClientRect();
    return new DOMRect(rect.left, list ? rect.bottom + 5 : rect.top - 7, rect.width, 2);
  }

  const fieldRect = (index: number) => list
    ?.querySelector(`[data-field-index="${index}"]`)
    ?.getBoundingClientRect();
  const target = fieldRect(indicator.index);
  if (!target) return null;
  if (indicator.placement === 'COL_LEFT' || indicator.placement === 'COL_RIGHT') {
    const x = indicator.placement === 'COL_LEFT' ? target.left - 8 : target.right + 6;
    return new DOMRect(x, target.top, 2, target.height);
  }

  // A narrow viewport can stack cards belonging to the same logical row.
  const peers = (rows[indicator.rowIndex]?.indices ?? [])
    .map(fieldRect)
    .filter((rect): rect is DOMRect => !!rect && Math.abs(rect.top - target.top) < 1);
  const left = Math.min(target.left, ...peers.map((rect) => rect.left));
  const right = Math.max(target.right, ...peers.map((rect) => rect.right));
  const bottom = Math.max(target.bottom, ...peers.map((rect) => rect.bottom));
  const y = indicator.placement === 'ROW_BEFORE' ? target.top - 7 : bottom + 5;
  return new DOMRect(left, y, right - left, 2);
}

function resolveFieldHoverIndicator(
  clientX: number,
  clientY: number,
  rect: DOMRect,
  rows: readonly FieldGridRow[],
  fields: readonly FormField[],
  targetIndex: number,
  activeSource: DragSource | null,
): Extract<DropIndicator, { kind: 'FIELD' }> | null {
  const targetRow = rows.find((row) => row.indices.includes(targetIndex));
  if (!targetRow) return null;

  const draggedType = resolveDraggedFieldType(activeSource, fields);
  const draggedCanvasIndex =
    activeSource?.kind === 'CANVAS_FIELD' ? activeSource.index : undefined;
  const relX = (clientX - rect.left) / Math.max(rect.width, 1);
  const relY = (clientY - rect.top) / Math.max(rect.height, 1);

  let placement: CanvasDropPlacement;

  if (draggedCanvasIndex === targetIndex) {
    if (targetRow.indices.length < 2) return null;
    if (relY <= 0.22) placement = 'ROW_BEFORE';
    else if (relY >= 0.78) placement = 'ROW_AFTER';
    else return null;
  } else if (targetRow.indices.length === 1) {
    if (
      relX <= 0.28 &&
      canDropAtCanvasPlacement(
        fields,
        targetIndex,
        'COL_LEFT',
        draggedType,
        draggedCanvasIndex,
      )
    ) {
      placement = 'COL_LEFT';
    } else if (
      relX >= 0.72 &&
      canDropAtCanvasPlacement(
        fields,
        targetIndex,
        'COL_RIGHT',
        draggedType,
        draggedCanvasIndex,
      )
    ) {
      placement = 'COL_RIGHT';
    } else {
      placement = relY < 0.5 ? 'ROW_BEFORE' : 'ROW_AFTER';
    }
  } else if (
    relY <= 0.25 &&
    canDropAtCanvasPlacement(
      fields,
      targetIndex,
      'ROW_BEFORE',
      draggedType,
      draggedCanvasIndex,
    )
  ) {
    placement = 'ROW_BEFORE';
  } else if (
    relY >= 0.75 &&
    canDropAtCanvasPlacement(
      fields,
      targetIndex,
      'ROW_AFTER',
      draggedType,
      draggedCanvasIndex,
    )
  ) {
    placement = 'ROW_AFTER';
  } else {
    const sideCandidate: CanvasDropPlacement =
      relX < 0.5 ? 'COL_LEFT' : 'COL_RIGHT';
    placement = canDropAtCanvasPlacement(
      fields,
      targetIndex,
      sideCandidate,
      draggedType,
      draggedCanvasIndex,
    )
      ? sideCandidate
      : relY < 0.5
        ? 'ROW_BEFORE'
        : 'ROW_AFTER';
  }

  if (
    !canDropAtCanvasPlacement(
      fields,
      targetIndex,
      placement,
      draggedType,
      draggedCanvasIndex,
    )
  ) {
    return null;
  }

  return {
    kind: 'FIELD',
    index: targetIndex,
    rowIndex: targetRow.rowIndex,
    placement,
  };
}

function parseDragSource(raw: string): DragSource | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || !('kind' in parsed)) {
      return null;
    }
    const candidate = parsed as Record<string, unknown>;
    if (
      candidate.kind === 'CANVAS_FIELD' &&
      typeof candidate.index === 'number'
    ) {
      return { kind: 'CANVAS_FIELD', index: candidate.index };
    }
    if (
      candidate.kind === 'PALETTE_TYPE' &&
      typeof candidate.fieldType === 'string' &&
      formFieldTypes.includes(candidate.fieldType as FormFieldType)
    ) {
      return {
        kind: 'PALETTE_TYPE',
        fieldType: candidate.fieldType as FormFieldType,
      };
    }
    if (
      candidate.kind === 'PALETTE_PRESET' &&
      typeof candidate.presetKey === 'string' &&
      requesterFieldPresets.some((preset) => preset.presetKey === candidate.presetKey)
    ) {
      return {
        kind: 'PALETTE_PRESET',
        presetKey: candidate.presetKey,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function emptyDraft(initialGroupId = ''): FormDraft {
  const fields = ['EMPLOYEE_CODE', 'REQUEST_DATE', 'FULL_NAME', 'DEPARTMENT_NAME'].reduce<FormField[]>(
    (currentFields, presetKey) => [
      ...currentFields,
      {
        ...createPresetField(presetKey, currentFields),
        layout: { columnSpan: 6 },
      },
    ],
    ensureSystemRequestFields([]),
  );
  return {
    code: '',
    name: '',
    groupId: initialGroupId !== 'UNGROUPED' ? initialGroupId : '',
    category: '',
    description: '',
    fields,
    settings: {
      accessScope: 'ALL',
      allowedDepartmentIds: [],
      allowedPositionCodes: [],
    },
  };
}

function orderPositionCodes(
  codeSet: ReadonlySet<string>,
  positions: FormBuilderReferenceData['positions'],
): string[] {
  const ordered: string[] = [];
  const seen = new Set<string>();
  for (const position of positions) {
    const code = position.code.trim().toUpperCase();
    if (code && codeSet.has(code) && !seen.has(code)) {
      seen.add(code);
      ordered.push(code);
    }
  }
  for (const code of codeSet) {
    if (!seen.has(code)) {
      seen.add(code);
      ordered.push(code);
    }
  }
  return ordered;
}

function toDraft(definition: FormDefinition): FormDraft {
  const { instructions, leaveDeduction, accessScope, allowedDepartmentIds, allowedPositionCodes } =
    definition.settings ?? {};
  const settings: FormDefinition['settings'] = {
    ...(instructions === undefined ? {} : { instructions }),
    ...(leaveDeduction ? { leaveDeduction: { enabled: leaveDeduction.enabled, fieldKey: leaveDeduction.fieldKey } } : {}),
    accessScope,
    allowedDepartmentIds,
    allowedPositionCodes,
  };
  const normalizedAllowedDepartmentIds = settings.allowedDepartmentIds ?? [];
  const normalizedAllowedPositionCodes = [
    ...new Set(
      (settings.allowedPositionCodes ?? [])
        .map((code) => code.trim().toUpperCase())
        .filter(Boolean),
    ),
  ];
  return {
    code: definition.code,
    name: definition.name,
    groupId: definition.group?.id ?? '',
    category: definition.category ?? '',
    description: definition.description ?? '',
    fields: ensureSystemRequestFields(definition.fields),
    settings: {
      ...settings,
      accessScope:
        settings.accessScope === 'RESTRICTED' &&
        (normalizedAllowedDepartmentIds.length > 0 || normalizedAllowedPositionCodes.length > 0)
          ? 'RESTRICTED'
          : 'ALL',
      allowedDepartmentIds: normalizedAllowedDepartmentIds,
      allowedPositionCodes: normalizedAllowedPositionCodes,
    },
  };
}

function fingerprint(value: FormDraft): string {
  return JSON.stringify(value);
}

function normalizeServerPath(path: string): string {
  return path.replace(/^definition\./, '').replace(/^body\./, '');
}

function focusIssue(
  issue: FormBuilderIssue,
  selectField: (index: number | null) => void,
) {
  const match = /^fields\.(\d+)/.exec(issue.path);
  if (match) {
    const index = Number(match[1]);
    selectField(index);
    window.requestAnimationFrame(() =>
      document
        .querySelector<HTMLElement>(`[data-field-index="${index}"]`)
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' }),
    );
    return;
  }
  window.requestAnimationFrame(() => {
    const target = document.querySelector<HTMLElement>(
      `[data-form-property="${issue.path}"]`,
    );
    target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const focusable =
      target?.matches('input, textarea, button, select')
        ? target
        : target?.querySelector<HTMLElement>('input, textarea, button, select') ?? target;
    focusable?.focus();
  });
}

function findEmptyFormulaIssues(fields: readonly FormField[]): FormBuilderIssue[] {
  const issues: FormBuilderIssue[] = [];
  fields.forEach((field, fieldIndex) => {
    if (field.formula !== undefined && field.formula.trim() === '') {
      issues.push({
        path: `fields.${fieldIndex}.formula`,
        message: 'Vui lòng nhập biểu thức công thức hoặc tắt chế độ tự động tính.',
      });
    }
    if (field.type === 'TABLE' && field.tableConfig?.columns) {
      field.tableConfig.columns.forEach((column, colIndex) => {
        if (column.formula !== undefined && column.formula.trim() === '') {
          issues.push({
            path: `fields.${fieldIndex}.tableConfig.columns.${colIndex}.formula`,
            message: 'Vui lòng nhập biểu thức công thức cột hoặc tắt chế độ tự động tính.',
          });
        }
      });
    }
  });
  return issues;
}

interface DepartmentTreeRow {
  department: FormBuilderReferenceData['departments'][number];
  depth: number;
  ancestorIds: string[];
  parentTrail: string;
}

function unitTypeLabel(unitType?: string): string | undefined {
  if (!unitType || !(unitType in ORGANIZATION_UNIT_TYPE_LABELS)) return undefined;
  return ORGANIZATION_UNIT_TYPE_LABELS[unitType as keyof typeof ORGANIZATION_UNIT_TYPE_LABELS];
}

function ScopeTreeCheckbox({
  checked,
  indeterminate,
  disabled = false,
  onChange,
}: {
  checked: boolean;
  indeterminate: boolean;
  disabled?: boolean;
  onChange: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (inputRef.current) {
      inputRef.current.indeterminate = indeterminate;
    }
  }, [indeterminate]);
  return (
    <input
      ref={inputRef}
      type="checkbox"
      checked={checked}
      disabled={disabled}
      onChange={onChange}
    />
  );
}

function isTopFormIssuePath(path: string): boolean {
  return path === 'code' || path === 'name' || path === 'groupId' || path === 'settings.accessScope';
}

function buildDepartmentTreeRows(
  departments: FormBuilderReferenceData['departments'],
): DepartmentTreeRow[] {
  const byId = new Map(departments.map((department) => [department.id, department]));
  const childrenByParent = new Map<string, FormBuilderReferenceData['departments']>();
  const roots: FormBuilderReferenceData['departments'] = [];

  for (const department of departments) {
    if (department.parentId && department.parentId !== department.id && byId.has(department.parentId)) {
      const existing = childrenByParent.get(department.parentId) ?? [];
      existing.push(department);
      childrenByParent.set(department.parentId, existing);
    } else {
      roots.push(department);
    }
  }

  const rows: DepartmentTreeRow[] = [];
  const visited = new Set<string>();

  function visit(
    department: FormBuilderReferenceData['departments'][number],
    depth: number,
    ancestorIds: string[],
    ancestorNames: string[],
  ) {
    if (visited.has(department.id)) return;
    visited.add(department.id);
    rows.push({
      department,
      depth,
      ancestorIds,
      parentTrail: ancestorNames.join(' › '),
    });
    const nextAncestors = [...ancestorIds, department.id];
    const nextNames = [...ancestorNames, department.name];
    for (const child of childrenByParent.get(department.id) ?? []) {
      visit(child, depth + 1, nextAncestors, nextNames);
    }
  }

  for (const root of roots) {
    visit(root, 0, [], []);
  }
  for (const department of departments) {
    if (!visited.has(department.id)) {
      visit(department, 0, [], []);
    }
  }
  return rows;
}
