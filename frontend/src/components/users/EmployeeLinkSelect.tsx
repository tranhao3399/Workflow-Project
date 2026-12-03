import { useMemo } from 'react'
import type { UserEmployeeOption } from '../../services/administration.service'
import { OrganizationManagerSelect, type ManagerSelectOption } from '../ui/OrganizationManagerSelect'

interface EmployeeLinkSelectProps {
  employees: readonly UserEmployeeOption[]
  value: string
  disabled?: boolean
  unlinkedLabel?: string
  ariaLabel?: string
  onChange: (employeeId: string) => void
}

export function EmployeeLinkSelect({
  employees,
  value,
  disabled = false,
  unlinkedLabel = 'Chưa liên kết',
  ariaLabel = 'Chọn hồ sơ nhân viên',
  onChange,
}: EmployeeLinkSelectProps) {
  const options = useMemo<ManagerSelectOption[]>(
    () =>
      employees.map((employee) => ({
        id: employee.id,
        employeeCode: employee.employeeCode,
        fullName: employee.fullName,
        searchKeywords: [employee.department, employee.position].filter(Boolean).join(' '),
      })),
    [employees],
  )

  return (
    <OrganizationManagerSelect
      ariaLabel={ariaLabel}
      options={options}
      value={value}
      disabled={disabled}
      placeholder={unlinkedLabel}
      searchPlaceholder="Tìm theo tên hoặc mã nhân viên..."
      emptyHint="Chưa có nhân viên khả dụng trong hệ thống."
      allowDeselect
      onChange={onChange}
    />
  )
}
