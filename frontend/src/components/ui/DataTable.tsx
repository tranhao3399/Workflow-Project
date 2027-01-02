import type { ReactNode } from 'react'
import './data-table.css'

const layouts = {
  codeNameStatus: { minWidth: 600, columns: ['30%', '50%', '20%'] },
  codeNameDescriptionStatus: { minWidth: 720, columns: ['20%', '28%', '36%', '16%'] },
  versionedDefinition: { minWidth: 880, columns: ['23%', '30%', '20%', '11%', '16%'] },
  departmentCatalog: { minWidth: 960, columns: ['15%', '23%', '13%', '18%', '17%', '14%'] },
  employeeCatalog: { minWidth: 1080, columns: ['12%', '17%', '18%', '17%', '13%', '12%', '11%'] },
  departmentPeople: { minWidth: 620, columns: ['42%', '22%', '36%'] },
  userCatalog: { minWidth: 820, columns: ['25%', '15%', '23%', '21%', '16%'] },
  workspaceModules: { minWidth: 680, columns: ['34%', '23%', '25%', '18%'] },
  ownRequests: { minWidth: 860, columns: ['22%', '29%', '16%', '17%', '16%'] },
  monitoredRequests: { minWidth: 960, columns: ['19%', '22%', '20%', '12%', '14%', '13%'] },
  pendingApprovals: { minWidth: 820, columns: ['19%', '30%', '22%', '15%', '14%'] },
  processedApprovals: { minWidth: 1010, columns: ['19%', '23%', '20%', '14%', '12%', '12%'] },
  auditLog: {
    minWidth: 'var(--audit-table-min-width, 920px)',
    columns: [
      'var(--audit-time-width, 132px)', 'auto', 'var(--audit-outcome-width, 116px)',
      'var(--audit-module-width, 196px)', 'var(--audit-actions-width, 100px)',
    ],
  },
  positionAssignments: { minWidth: 520, columns: ['56px', '30%', 'auto'] },
  positionAssignmentsEdit: { minWidth: 520, columns: ['48px', '56px', '30%', 'auto'] },
  codeNamePicker: { minWidth: 300, columns: ['44px', '35%', 'auto'] },
  roleAssignments: { minWidth: 360, columns: ['35%', '65%'] },
  roleAssignmentsEdit: { minWidth: 360, columns: ['35%', 'auto', '56px'] },
} satisfies Record<string, { minWidth: number | string; columns: string[] }>

interface DataTableProps {
  children: ReactNode
  className?: string
  layout: keyof typeof layouts
}

interface EmptyTableRowProps {
  colSpan: number
  message: string
}

export function DataTable({ children, className = '', layout }: DataTableProps) {
  const { minWidth, columns } = layouts[layout]
  return (
    <div className="table-wrap data-table-wrap">
      <table className={`data-table ${className}`.trim()} style={{ minWidth }}>
        <colgroup>
          {columns.map((width, index) => <col key={index} style={{ width }} />)}
        </colgroup>
        {children}
      </table>
    </div>
  )
}

export function EmptyTableRow({ colSpan, message }: EmptyTableRowProps) {
  return <tr className="table-empty-row"><td colSpan={colSpan}>{message}</td></tr>
}
