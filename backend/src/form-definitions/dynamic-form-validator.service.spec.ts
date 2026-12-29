import { describe, expect, it } from 'vitest';
import { DynamicFormValidatorService } from './dynamic-form-validator.service.js';
import { evaluateFormCalculations } from './form-calculation.helper.js';
import { Mongoose } from 'mongoose';
import { FormDefinitionSchema } from './schemas/form-definition.schema.js';

const tableField = {
  key: 'items',
  label: 'Danh sách hàng hóa',
  type: 'TABLE',
  required: true,
  order: 10,
  tableConfig: {
    minRows: 1,
    maxRows: 10,
    allowAddRows: true,
    allowRemoveRows: true,
    columns: [
      { key: 'description', label: 'Nội dung', type: 'TEXT', required: true, order: 10, validation: { minLength: 2 } },
      { key: 'quantity', label: 'Số lượng', type: 'NUMBER', required: true, order: 20, validation: { min: 1 } },
      {
        key: 'unit',
        label: 'Đơn vị',
        type: 'SELECT',
        required: true,
        order: 30,
        options: [{ value: 'ITEM', label: 'Cái', order: 10, isActive: true }],
      },
    ],
  },
};

describe('DynamicFormValidatorService TABLE fields', () => {
  const validator = new DynamicFormValidatorService();

  it.each(['draft', 'submit'] as const)('TC-FORM-106: given hydrated Mongoose table columns in %s mode, then reject fractional currency at its exact cell', (mode) => {
    const Form = new Mongoose().model('FormDefinition', FormDefinitionSchema);
    const form = new Form({ fields: [{
      key: 'items', label: 'Items', type: 'TABLE', order: 1,
      tableConfig: { minRows: 1, maxRows: 5, columns: [
        { key: 'money', label: 'Amount', type: 'CURRENCY', order: 1 },
        { key: 'quantity', label: 'Quantity', type: 'NUMBER', order: 2 },
      ] },
    }] });
    const rejected = validator.validateFormData({ fields: form.fields }, { items: [{ money: 10.5, quantity: 1.5 }] }, { mode });
    expect(rejected.errors).toContainEqual(expect.objectContaining({ fieldKey: 'items.0.money', code: 'CURRENCY_INTEGER_REQUIRED' }));
    expect(validator.validateFormData({ fields: form.fields }, { items: [{ money: 10, quantity: 1.5 }] }, { mode })).toEqual({ valid: true, errors: [] });
  });

  it('given selection defaults, when the definition is validated, then valid single and multiple defaults are accepted', () => {
    const errors = validator.validateDefinition([
      {
        key: 'leave_type',
        label: 'Loại nghỉ phép',
        type: 'SELECT',
        required: true,
        order: 10,
        options: [
          { value: 'ANNUAL', label: 'Nghỉ phép năm', order: 10, isActive: true },
          { value: 'UNPAID', label: 'Nghỉ không lương', order: 20, isActive: true },
        ],
        defaultValue: 'ANNUAL',
      },
      {
        key: 'recipients',
        label: 'Nơi nhận',
        type: 'MULTI_SELECT',
        required: false,
        order: 20,
        options: [
          { value: 'HR', label: 'Nhân sự', order: 10, isActive: true },
          { value: 'MANAGER', label: 'Quản lý', order: 20, isActive: true },
        ],
        defaultValue: ['HR', 'MANAGER'],
      },
    ]);

    expect(errors).toEqual([]);
  });

  it('given a selection default outside the option list, when the definition is validated, then saving is rejected', () => {
    const errors = validator.validateDefinition([
      {
        key: 'leave_type',
        label: 'Loại nghỉ phép',
        type: 'SELECT',
        required: true,
        order: 10,
        options: [
          { value: 'ANNUAL', label: 'Nghỉ phép năm', order: 10, isActive: true },
        ],
        defaultValue: 'UNKNOWN',
      },
    ]);

    expect(errors).toContainEqual(expect.objectContaining({
      path: 'fields.0.defaultValue',
      code: 'INVALID_DEFAULT_INVALID_TYPE',
    }));
  });

  it('given a form with or without legacy request metadata, when system fields are normalized, then code and status are stripped and non-system autoFill rules remain', () => {
    const normalized = validator.ensureSystemRequestFields([
      {
        key: 'request_code',
        label: 'Mã phiếu',
        type: 'TEXT',
        required: false,
        order: 5,
        autoFill: { source: 'REQUEST_CODE', readOnly: true },
      },
      { key: 'reason', label: 'Lý do', type: 'TEXTAREA', required: true, order: 10 },
      {
        key: 'employee_name',
        label: 'Họ và tên',
        type: 'TEXT',
        required: true,
        order: 15,
        autoFill: { source: 'REQUESTER_FULL_NAME', readOnly: true },
      },
      {
        key: 'request_status',
        label: 'Trạng thái',
        type: 'TEXT',
        required: false,
        order: 20,
        layout: { columnSpan: 12 },
        autoFill: { source: 'REQUEST_STATUS', readOnly: true },
      },
    ]);

    expect(normalized.map((field) => field.key)).toEqual(['reason', 'employee_name']);
    expect(normalized[1]).toEqual(expect.objectContaining({ required: false }));
    expect(() => validator.assertSystemRequestFieldsValid(normalized)).not.toThrow();
  });

  it('given legacy request code or status fields in formData, when request data is validated, then unknown legacy system keys do not block submission', () => {
    const result = validator.validateFormData(
      {
        fields: [
          {
            key: 'request_code',
            label: 'Mã phiếu',
            type: 'TEXT',
            required: true,
            order: 10,
            autoFill: { source: 'REQUEST_CODE', readOnly: true },
          },
          { key: 'reason', label: 'Lý do', type: 'TEXTAREA', required: true, order: 20 },
        ],
      },
      { request_code: 'OLD-001', reason: 'Công việc' },
    );

    expect(result).toEqual({ valid: true, errors: [] });
  });

  it('given a valid table definition and rows, when the request data is validated, then every row is accepted', () => {
    const result = validator.validateFormData({ fields: [tableField] }, {
      items: [{ description: 'Laptop', quantity: 2, unit: 'ITEM' }],
    });

    expect(result).toEqual({ valid: true, errors: [] });
  });

  it('given a required table cell is empty, when the request data is validated, then the exact row and column are rejected', () => {
    const result = validator.validateFormData({ fields: [tableField] }, {
      items: [{ description: 'Laptop', quantity: undefined, unit: 'ITEM' }],
    });

    expect(result.valid).toBe(false);
    expect(result.errors).toContainEqual(expect.objectContaining({ fieldKey: 'items.0.quantity', code: 'REQUIRED' }));
  });

  it('given a table row contains an undeclared column, when the request data is validated, then that column is rejected', () => {
    const result = validator.validateFormData({ fields: [tableField] }, {
      items: [{ description: 'Laptop', quantity: 1, unit: 'ITEM', secret: 'not-allowed' }],
    });

    expect(result.valid).toBe(false);
    expect(result.errors).toContainEqual(expect.objectContaining({ fieldKey: 'items.0.secret', code: 'UNKNOWN_TABLE_COLUMN' }));
  });

  it('given duplicate table column keys, when the form definition is validated, then publishing is blocked', () => {
    const invalidField = structuredClone(tableField);
    invalidField.tableConfig.columns[1].key = 'description';

    const errors = validator.validateDefinition([invalidField]);

    expect(errors).toContainEqual(expect.objectContaining({ code: 'DUPLICATE_TABLE_COLUMN_KEY' }));
  });

  it('given compatible requester autoFill configuration on TEXT, EMAIL, PHONE, and DATE fields, when definition is validated, then it passes', () => {
    const errors = validator.validateDefinition([
      {
        key: 'employee_code',
        label: 'Mã nhân viên',
        type: 'TEXT',
        required: true,
        order: 10,
        autoFill: { source: 'REQUESTER_EMPLOYEE_CODE', readOnly: true },
      },
      {
        key: 'requester_email',
        label: 'Email liên hệ',
        type: 'EMAIL',
        required: false,
        order: 20,
        autoFill: { source: 'REQUESTER_EMAIL', readOnly: false },
      },
      {
        key: 'request_date',
        label: 'Ngày tạo phiếu',
        type: 'DATE',
        required: true,
        order: 30,
        autoFill: { source: 'CURRENT_DATE', readOnly: true },
      },
    ]);

    expect(errors).toEqual([]);
  });

  it('given an incompatible autoFill source on a SELECT or NUMBER field, when definition is validated, then INCOMPATIBLE_AUTO_FILL_SOURCE is returned', () => {
    const errors = validator.validateDefinition([
      {
        key: 'amount',
        label: 'Số tiền',
        type: 'NUMBER',
        required: true,
        order: 10,
        autoFill: { source: 'REQUESTER_EMPLOYEE_CODE', readOnly: true },
      },
    ]);

    expect(errors).toContainEqual(expect.objectContaining({ code: 'INCOMPATIBLE_AUTO_FILL_SOURCE' }));
  });

  it('given a section followed by an input field, when definition and request data are validated, then the section is accepted without request data', () => {
    const fields = [
      {
        key: 'travel_information',
        label: 'Thông tin chuyến đi',
        type: 'SECTION',
        required: false,
        order: 10,
        helpText: 'Các thông tin chung của chuyến công tác.',
      },
      {
        key: 'destination',
        label: 'Điểm đến',
        type: 'TEXT',
        required: true,
        order: 20,
      },
    ];

    expect(validator.validateDefinition(fields)).toEqual([]);
    expect(validator.validateFormData({ fields }, { destination: 'Hà Nội' })).toEqual({
      valid: true,
      errors: [],
    });
  });

  it('given a section is configured as required or receives submitted data, when validated, then both invalid uses are rejected', () => {
    const fields = [
      {
        key: 'cost_information',
        label: 'Thông tin chi phí',
        type: 'SECTION',
        required: true,
        order: 10,
      },
    ];

    expect(validator.validateDefinition(fields)).toContainEqual(
      expect.objectContaining({ code: 'SECTION_CANNOT_BE_REQUIRED' }),
    );
    const validSection = [{ ...fields[0], required: false }];
    expect(validator.validateFormData({ fields: validSection }, { cost_information: 'not-allowed' }).errors).toContainEqual(
      expect.objectContaining({ fieldKey: 'cost_information', code: 'UNKNOWN_FIELD' }),
    );
  });

  it('given numeric and currency fields, when zero, a decimal number, negative values, and decimal currency are validated, then only supported non-negative values pass', () => {
    const fields = [
      { key: 'leave_days', label: 'Số ngày nghỉ', type: 'NUMBER', required: true, order: 10 },
      { key: 'amount', label: 'Số tiền', type: 'CURRENCY', required: true, order: 20 },
    ];

    expect(validator.validateFormData({ fields }, { leave_days: 0.5, amount: 0 })).toEqual({
      valid: true,
      errors: [],
    });
    expect(validator.validateFormData({ fields }, { leave_days: -0.5, amount: -1 }).errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ fieldKey: 'leave_days', code: 'NON_NEGATIVE_REQUIRED' }),
        expect.objectContaining({ fieldKey: 'amount', code: 'NON_NEGATIVE_REQUIRED' }),
      ]),
    );
    expect(validator.validateFormData({ fields }, { leave_days: 1.25, amount: 10.5 }).errors).toContainEqual(
      expect.objectContaining({ fieldKey: 'amount', code: 'CURRENCY_INTEGER_REQUIRED' }),
    );
  });

  it('given a phone field, when local or international digits are submitted, then an optional leading plus is accepted and letters are rejected', () => {
    const fields = [
      { key: 'phone', label: 'Số điện thoại', type: 'PHONE', required: true, order: 10 },
    ];

    expect(validator.validateFormData({ fields }, { phone: '0901234567' })).toEqual({ valid: true, errors: [] });
    expect(validator.validateFormData({ fields }, { phone: '+84901234567' })).toEqual({ valid: true, errors: [] });
    expect(validator.validateFormData({ fields }, { phone: '+84ABC123' }).errors).toContainEqual(
      expect.objectContaining({ fieldKey: 'phone', code: 'INVALID_PHONE' }),
    );
  });

  it('given min and max or minLength and maxLength where max < min, or default value out of bounds, when definition is validated, then saving is rejected', () => {
    const invalidInvertedNumeric = [
      { key: 'leave_days', label: 'Số ngày nghỉ', type: 'NUMBER', required: true, order: 10, validation: { min: 5, max: 4 } },
    ];
    const invalidInvertedText = [
      { key: 'reason', label: 'Lý do', type: 'TEXT', required: true, order: 10, validation: { minLength: 15, maxLength: 10 } },
    ];
    const invalidDefaultBelowMin = [
      { key: 'amount', label: 'Số lượng', type: 'NUMBER', required: true, order: 10, defaultValue: 0, validation: { min: 4, max: 10 } },
    ];
    const invalidDefaultAboveMax = [
      { key: 'amount', label: 'Số lượng', type: 'NUMBER', required: true, order: 10, defaultValue: 15, validation: { min: 4, max: 10 } },
    ];
    const invalidDefaultTextTooShort = [
      { key: 'reason', label: 'Lý do', type: 'TEXT', required: true, order: 10, defaultValue: 'abc', validation: { minLength: 5, maxLength: 20 } },
    ];
    const invalidDefaultTextTooLong = [
      { key: 'reason', label: 'Lý do', type: 'TEXT', required: true, order: 10, defaultValue: '12345678901', validation: { minLength: 2, maxLength: 10 } },
    ];
    const validNumericAndText = [
      { key: 'leave_days', label: 'Số ngày nghỉ', type: 'NUMBER', required: true, order: 10, defaultValue: 4, validation: { min: 4, max: 4 } },
      { key: 'reason', label: 'Lý do', type: 'TEXT', required: true, order: 20, defaultValue: 'Hợp lệ nè', validation: { minLength: 5, maxLength: 50 } },
    ];

    expect(validator.validateDefinition(invalidInvertedNumeric)).toContainEqual(
      expect.objectContaining({ path: 'fields.0.validation.max', code: 'INVALID_RANGE' }),
    );
    expect(validator.validateDefinition(invalidInvertedText)).toContainEqual(
      expect.objectContaining({ path: 'fields.0.validation.maxLength', code: 'INVALID_LENGTH_RANGE' }),
    );
    expect(validator.validateDefinition(invalidDefaultBelowMin)).toContainEqual(
      expect.objectContaining({ path: 'fields.0.defaultValue', code: 'INVALID_DEFAULT_MIN' }),
    );
    expect(validator.validateDefinition(invalidDefaultAboveMax)).toContainEqual(
      expect.objectContaining({ path: 'fields.0.defaultValue', code: 'INVALID_DEFAULT_MAX' }),
    );
    expect(validator.validateDefinition(invalidDefaultTextTooShort)).toContainEqual(
      expect.objectContaining({ path: 'fields.0.defaultValue', code: 'INVALID_DEFAULT_MIN_LENGTH' }),
    );
    expect(validator.validateDefinition(invalidDefaultTextTooLong)).toContainEqual(
      expect.objectContaining({ path: 'fields.0.defaultValue', code: 'INVALID_DEFAULT_MAX_LENGTH' }),
    );
    expect(validator.validateDefinition(validNumericAndText)).toHaveLength(0);
  });

  it('given standalone formula, table row-level formula, and SUM aggregation, when evaluated, then values are calculated in topological order', () => {
    const fields = [
      {
        key: 'bang_vat_tu',
        label: 'Bảng chi tiết vật tư',
        type: 'TABLE',
        required: true,
        order: 10,
        tableConfig: {
          minRows: 1,
          maxRows: 10,
          allowAddRows: true,
          allowRemoveRows: true,
          columns: [
            { key: 'so_luong', label: 'Số lượng', type: 'NUMBER', required: true, order: 10 },
            { key: 'don_gia', label: 'Đơn giá', type: 'CURRENCY', required: true, order: 20 },
            {
              key: 'thanh_tien',
              label: 'Thành tiền',
              type: 'CURRENCY',
              required: false,
              order: 30,
              formula: '[so_luong] * [don_gia]',
            },
          ],
        },
      },
      {
        key: 'tong_tien_hang',
        label: 'Tổng tiền hàng',
        type: 'CURRENCY',
        required: false,
        order: 20,
        formula: 'SUM([bang_vat_tu].[thanh_tien])',
      },
      {
        key: 'giam_gia',
        label: 'Giảm giá',
        type: 'CURRENCY',
        required: false,
        order: 30,
      },
      {
        key: 'tong_thanh_toan',
        label: 'Tổng thanh toán',
        type: 'CURRENCY',
        required: false,
        order: 40,
        formula: '[tong_tien_hang] - [giam_gia]',
      },
    ];

    expect(validator.validateDefinition(fields)).toEqual([]);

    const evaluated = evaluateFormCalculations(fields, {
      bang_vat_tu: [
        { so_luong: 2, don_gia: 150000 },
        { so_luong: 3, don_gia: 200000 },
      ],
      giam_gia: 50000,
    });

    expect(evaluated).toEqual({
      bang_vat_tu: [
        { so_luong: 2, don_gia: 150000, thanh_tien: 300000 },
        { so_luong: 3, don_gia: 200000, thanh_tien: 600000 },
      ],
      tong_tien_hang: 900000,
      giam_gia: 50000,
      tong_thanh_toan: 850000,
    });

    expect(
      validator.validateFormData(
        { fields },
        {
          bang_vat_tu: [
            { so_luong: 2, don_gia: 150000 },
            { so_luong: 3, don_gia: 200000 },
          ],
          giam_gia: 50000,
        },
      ),
    ).toEqual({ valid: true, errors: [] });
  });

  it('given circular formula dependencies between fields or table columns, when definition is validated, then CIRCULAR_FORMULA_DEPENDENCY is returned', () => {
    const circularStandalone = [
      { key: 'field_a', label: 'Trường A', type: 'NUMBER', required: false, order: 10, formula: '[field_b] + 1' },
      { key: 'field_b', label: 'Trường B', type: 'NUMBER', required: false, order: 20, formula: '[field_a] + 1' },
    ];

    const circularTableColumns = [
      {
        key: 'items',
        label: 'Chi tiết',
        type: 'TABLE',
        required: false,
        order: 10,
        tableConfig: {
          minRows: 0,
          maxRows: 10,
          allowAddRows: true,
          allowRemoveRows: true,
          columns: [
            { key: 'col_a', label: 'Cột A', type: 'NUMBER', required: false, order: 10, formula: '[col_b] * 2' },
            { key: 'col_b', label: 'Cột B', type: 'NUMBER', required: false, order: 20, formula: '[col_a] + 5' },
          ],
        },
      },
    ];

    expect(validator.validateDefinition(circularStandalone)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ path: 'fields.0.formula', code: 'CIRCULAR_FORMULA_DEPENDENCY' }),
        expect.objectContaining({ path: 'fields.1.formula', code: 'CIRCULAR_FORMULA_DEPENDENCY' }),
      ]),
    );
    expect(validator.validateDefinition(circularTableColumns)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: 'fields.0.tableConfig.columns.0.formula',
          code: 'CIRCULAR_FORMULA_DEPENDENCY',
        }),
      ]),
    );
  });

  it('given incomplete formula syntax missing a right-hand operand, when definition is validated, then INVALID_FORMULA_SYNTAX is returned', () => {
    const brokenFormula = [
      { key: 'so_tien', label: 'Số tiền', type: 'CURRENCY', required: false, order: 10 },
      { key: 'tong', label: 'Tổng', type: 'CURRENCY', required: false, order: 20, formula: '[so_tien] + ' },
    ];

    expect(validator.validateDefinition(brokenFormula)).toEqual([
      expect.objectContaining({
        path: 'fields.1.formula',
        code: 'INVALID_FORMULA_SYNTAX',
        message: 'Cú pháp không hợp lệ.',
      }),
    ]);
  });

  it('given leave auto-fill fields and valid leaveDeduction settings, when definition is validated, then no errors are returned', () => {
    const errors = validator.validateDefinition(
      [
        {
          key: 'annual_leave_days',
          label: 'Số ngày phép còn lại',
          type: 'NUMBER',
          required: false,
          order: 10,
          autoFill: { source: 'REQUESTER_ANNUAL_LEAVE_DAYS', readOnly: true },
        },
        {
          key: 'direct_manager_name',
          label: 'Quản lý trực tiếp',
          type: 'TEXT',
          required: false,
          order: 20,
          autoFill: { source: 'REQUESTER_DIRECT_MANAGER_NAME', readOnly: true },
        },
        {
          key: 'so_ngay_nghi',
          label: 'Số ngày nghỉ',
          type: 'NUMBER',
          required: true,
          order: 30,
        },
      ],
      {
        leaveDeduction: {
          enabled: true,
          fieldKey: 'so_ngay_nghi',
          allowNegative: false,
        },
      },
    );

    expect(errors).toEqual([]);
  });

  it('given invalid leaveDeduction settings or incompatible leave auto-fill type, when definition is validated, then clear validation errors are returned', () => {
    const badAutoFill = validator.validateDefinition([
      {
        key: 'annual_leave_days',
        label: 'Số ngày phép còn lại',
        type: 'TEXT',
        required: false,
        order: 10,
        autoFill: { source: 'REQUESTER_ANNUAL_LEAVE_DAYS', readOnly: true },
      },
    ]);
    expect(badAutoFill).toContainEqual(expect.objectContaining({
      path: 'fields.0.autoFill.source',
      code: 'INCOMPATIBLE_AUTO_FILL_SOURCE',
    }));

    const missingFieldKey = validator.validateDefinition(
      [{ key: 'so_ngay_nghi', label: 'Số ngày nghỉ', type: 'NUMBER', required: true, order: 10 }],
      { leaveDeduction: { enabled: true } },
    );
    expect(missingFieldKey).toContainEqual(expect.objectContaining({
      path: 'settings.leaveDeduction.fieldKey',
      code: 'LEAVE_DEDUCTION_FIELD_REQUIRED',
    }));

    const autoFillTarget = validator.validateDefinition(
      [
        {
          key: 'annual_leave_days',
          label: 'Số ngày phép còn lại',
          type: 'NUMBER',
          required: false,
          order: 10,
          autoFill: { source: 'REQUESTER_ANNUAL_LEAVE_DAYS', readOnly: true },
        },
      ],
      { leaveDeduction: { enabled: true, fieldKey: 'annual_leave_days' } },
    );
    expect(autoFillTarget).toContainEqual(expect.objectContaining({
      path: 'settings.leaveDeduction.fieldKey',
      code: 'LEAVE_DEDUCTION_AUTOFILL_NOT_ALLOWED',
    }));

    const nonNumberTarget = validator.validateDefinition(
      [{ key: 'reason', label: 'Lý do', type: 'TEXT', required: true, order: 10 }],
      { leaveDeduction: { enabled: true, fieldKey: 'reason' } },
    );
    expect(nonNumberTarget).toContainEqual(expect.objectContaining({
      path: 'settings.leaveDeduction.fieldKey',
      code: 'LEAVE_DEDUCTION_FIELD_TYPE_INVALID',
    }));
  });

  it('given GREATER_THAN_OR_EQUALS and LESS_THAN_OR_EQUALS visibility operators and negative formula values, when validated, then inclusive bounds work and formula deltas may be negative', () => {
    const fields = [
      { key: 'tam_ung', label: 'Tạm ứng', type: 'CURRENCY', required: true, order: 10 },
      { key: 'thuc_chi', label: 'Thực chi', type: 'CURRENCY', required: true, order: 20 },
      {
        key: 'chenh_lech',
        label: 'Chênh lệch',
        type: 'NUMBER',
        required: false,
        order: 30,
        formula: '[thuc_chi] - [tam_ung]',
      },
      {
        key: 'ghi_chu_hoan_ung',
        label: 'Ghi chú hoàn ứng',
        type: 'TEXT',
        required: true,
        order: 40,
        visibilityCondition: {
          fieldKey: 'tam_ung',
          operator: 'GREATER_THAN_OR_EQUALS',
          value: 10000000,
        },
      },
      {
        key: 'xac_nhan_chi_nho',
        label: 'Xác nhận chi nhỏ',
        type: 'TEXT',
        required: true,
        order: 50,
        visibilityCondition: {
          fieldKey: 'tam_ung',
          operator: 'LESS_THAN_OR_EQUALS',
          value: 500000,
        },
      },
    ];

    expect(validator.validateDefinition(fields)).toEqual([]);
    const calculated = evaluateFormCalculations(fields, {
      tam_ung: 10000000,
      thuc_chi: 8500000,
      ghi_chu_hoan_ung: 'Chuyển khoản',
    });
    expect(calculated.chenh_lech).toBe(-1500000);
    expect(
      validator.validateFormData(
        { fields },
        calculated,
      ),
    ).toEqual({ valid: true, errors: [] });

    expect(
      validator.validateFormData(
        { fields },
        { tam_ung: 10000000, thuc_chi: 8500000, chenh_lech: -1500000 },
      ).errors,
    ).toContainEqual(expect.objectContaining({ fieldKey: 'ghi_chu_hoan_ung', code: 'REQUIRED' }));

    expect(
      validator.validateFormData(
        { fields },
        { tam_ung: 500000, thuc_chi: 500000, chenh_lech: 0 },
      ).errors,
    ).toContainEqual(expect.objectContaining({ fieldKey: 'xac_nhan_chi_nho', code: 'REQUIRED' }));
  });

  it('given hydrated Mongoose-like field subdocuments with toObject and visibilityCondition, when validateDefinition runs during publish, then prototype visibilityCondition values are validated cleanly', () => {
    const plainFields = [
      { key: 'tam_ung', label: 'Tạm ứng', type: 'CURRENCY', required: true, order: 10 },
      {
        key: 'ghi_chu',
        label: 'Ghi chú',
        type: 'TEXT',
        required: true,
        order: 20,
        visibilityCondition: {
          fieldKey: 'tam_ung',
          operator: 'GREATER_THAN_OR_EQUALS',
          value: 10000000,
        },
      },
    ];
    const hydratedSubdocLike = plainFields.map((field) => ({
      ...('visibilityCondition' in field
        ? {
            key: field.key,
            label: field.label,
            type: field.type,
            required: field.required,
            order: field.order,
            visibilityCondition: Object.create({
              fieldKey: field.visibilityCondition?.fieldKey,
              operator: field.visibilityCondition?.operator,
              value: field.visibilityCondition?.value,
            }),
          }
        : field),
      toObject: () => field,
    }));

    expect(validator.validateDefinition(hydratedSubdocLike)).toEqual([]);
  });

  it('rejects rollover dates in DATETIME and allows real leap days', () => {
    const validator = new DynamicFormValidatorService();
    const form = { fields: [{ key: 'when', label: 'When', type: 'DATETIME' as const, required: true, order: 1 }] };
    expect(validator.validateFormData(form, { when: '2026-02-30T09:00' }).valid).toBe(false);
    expect(validator.validateFormData(form, { when: '2024-02-29T09:00:00.000Z' }).valid).toBe(true);
  });

  it('given DATETIME fields with strict minDateFieldKey comparison, when validating definition and form data, then rejects equal or earlier timestamps and accepts strictly later timestamps', () => {
    const fields = [
      { key: 'ngay_nhan', label: 'Ngày nhận', type: 'DATETIME', required: true, order: 10 },
      {
        key: 'ngay_tra',
        label: 'Ngày trả',
        type: 'DATETIME',
        required: false,
        order: 20,
        validation: { minDateFieldKey: 'ngay_nhan', minDateStrict: true },
      },
    ];

    expect(validator.validateDefinition(fields)).toEqual([]);

    const equalResult = validator.validateFormData(
      { fields },
      { ngay_nhan: '2026-11-30T09:00', ngay_tra: '2026-11-30T09:00' },
    );
    expect(equalResult.valid).toBe(false);
    expect(equalResult.errors).toContainEqual({
      fieldKey: 'ngay_tra',
      code: 'DATE_BEFORE_MIN_FIELD',
      message: 'Ngày trả phải sau Ngày nhận.',
    });

    const earlierResult = validator.validateFormData(
      { fields },
      { ngay_nhan: '2026-11-30T09:00', ngay_tra: '2026-11-30T08:30' },
    );
    expect(earlierResult.valid).toBe(false);

    const laterSameDayResult = validator.validateFormData(
      { fields },
      { ngay_nhan: '2026-11-30T09:00', ngay_tra: '2026-11-30T09:30' },
    );
    expect(laterSameDayResult).toEqual({ valid: true, errors: [] });
  });

  it('given DATE reference compared with DATETIME before 07:00 local time, when validating, then normalizes DATE to local 00:00 without UTC offset rejection', () => {
    const fields = [
      { key: 'ngay_tao', label: 'Ngày tạo phiếu', type: 'DATE', required: true, order: 10 },
      {
        key: 'ngay_tra',
        label: 'Ngày trả',
        type: 'DATETIME',
        required: false,
        order: 20,
        validation: { minDateFieldKey: 'ngay_tao', minDateStrict: true },
      },
    ];

    const result = validator.validateFormData(
      { fields },
      { ngay_tao: '2026-11-30', ngay_tra: '2026-11-30T06:30' },
    );
    expect(result).toEqual({ valid: true, errors: [] });
  });

  it('given a conditional DATETIME field hidden by visibilityCondition, when validating even with stale earlier timestamp, then skips range check', () => {
    const fields = [
      {
        key: 'loai_thiet_bi',
        label: 'Loại thiết bị',
        type: 'SELECT',
        required: true,
        order: 10,
        options: [
          { value: 'LAPTOP', label: 'Laptop', order: 10, isActive: true },
          { value: 'PAPER', label: 'Giấy A4', order: 20, isActive: true },
        ],
      },
      { key: 'ngay_nhan', label: 'Ngày nhận', type: 'DATETIME', required: false, order: 20 },
      {
        key: 'ngay_tra',
        label: 'Ngày trả',
        type: 'DATETIME',
        required: false,
        order: 30,
        validation: { minDateFieldKey: 'ngay_nhan', minDateStrict: true },
        visibilityCondition: { fieldKey: 'loai_thiet_bi', operator: 'EQUALS', value: 'LAPTOP' },
      },
    ];

    const hiddenResult = validator.validateFormData(
      { fields },
      { loai_thiet_bi: 'PAPER', ngay_nhan: '2026-11-30T10:00', ngay_tra: '2026-11-30T08:00' },
    );
    expect(hiddenResult).toEqual({ valid: true, errors: [] });

    const emptyVisibleResult = validator.validateFormData(
      { fields },
      { loai_thiet_bi: 'LAPTOP', ngay_nhan: '2026-11-30T10:00' },
    );
    expect(emptyVisibleResult).toEqual({ valid: true, errors: [] });
  });

  it('given circular minDateFieldKey references between two fields, when validating definition, then rejects the cycle', () => {
    const errors = validator.validateDefinition([
      {
        key: 'ngay_nhan',
        label: 'Ngày nhận',
        type: 'DATETIME',
        required: true,
        order: 10,
        validation: { minDateFieldKey: 'ngay_tra' },
      },
      {
        key: 'ngay_tra',
        label: 'Ngày trả',
        type: 'DATETIME',
        required: false,
        order: 20,
        validation: { minDateFieldKey: 'ngay_nhan' },
      },
    ]);

    expect(errors).toContainEqual(expect.objectContaining({
      code: 'DATE_REFERENCE_CYCLE',
    }));
  });

  it('given draft mode, when required fields are empty or cross-field ranges are incomplete, then saves without REQUIRED or range errors while still rejecting invalid field types', () => {
    const fields = [
      { key: 'loai_thiet_bi', label: 'Loại thiết bị', type: 'SELECT', required: true, order: 10, options: [{ value: 'LAPTOP', label: 'Laptop', order: 10, isActive: true }] },
      { key: 'so_luong', label: 'Số lượng', type: 'NUMBER', required: true, order: 20, validation: { min: 1, max: 10 } },
      { key: 'ngay_nhan', label: 'Ngày nhận', type: 'DATETIME', required: true, order: 30 },
      { key: 'ngay_tra', label: 'Ngày trả', type: 'DATETIME', required: false, order: 40, validation: { minDateFieldKey: 'ngay_nhan', minDateStrict: true } },
    ];

    // Partial draft missing required ngay_nhan and exceeding strict submit constraints should still pass draft mode
    const partialDraftResult = validator.validateFormData(
      { fields },
      { loai_thiet_bi: 'LAPTOP', so_luong: 20, ngay_tra: '2026-11-30T08:00' },
      { mode: 'draft' },
    );
    expect(partialDraftResult).toEqual({ valid: true, errors: [] });

    // Strict submit mode still enforces required fields and numeric limits
    const submitResult = validator.validateFormData(
      { fields },
      { loai_thiet_bi: 'LAPTOP', so_luong: 20, ngay_tra: '2026-11-30T08:00' },
    );
    expect(submitResult.valid).toBe(false);
    expect(submitResult.errors.map((e) => e.code)).toEqual(expect.arrayContaining(['MAX', 'REQUIRED']));

    // Draft mode still rejects wrong value types on entered fields (e.g. non-number in NUMBER field)
    const invalidTypeDraftResult = validator.validateFormData(
      { fields },
      { loai_thiet_bi: 'LAPTOP', so_luong: 'abc' },
      { mode: 'draft' },
    );
    expect(invalidTypeDraftResult.valid).toBe(false);
    expect(invalidTypeDraftResult.errors).toContainEqual(expect.objectContaining({
      fieldKey: 'so_luong',
      code: 'INVALID_TYPE',
    }));
  });

  it('given DAYS formula referencing two DATE fields, when validating definition and calculating values, then computes inclusive calendar days cleanly', () => {
    const fields = [
      { key: 'start_date', label: 'Từ ngày', type: 'DATE', required: true, order: 10 },
      {
        key: 'end_date',
        label: 'Đến ngày',
        type: 'DATE',
        required: true,
        order: 20,
        validation: { minDateFieldKey: 'start_date' },
      },
      {
        key: 'total_days',
        label: 'Tổng số ngày',
        type: 'NUMBER',
        required: false,
        order: 30,
        formula: 'DAYS([start_date], [end_date])',
      },
    ];

    expect(validator.validateDefinition(fields)).toEqual([]);

    const sameDay = evaluateFormCalculations(fields, {
      start_date: '2026-12-10',
      end_date: '2026-12-10',
    });
    expect(sameDay.total_days).toBe(1);

    const multiDay = evaluateFormCalculations(fields, {
      start_date: '2026-12-10',
      end_date: '2026-12-12',
    });
    expect(multiDay.total_days).toBe(3);

    const invalidOrder = evaluateFormCalculations(fields, {
      start_date: '2026-12-12',
      end_date: '2026-12-10',
    });
    expect(invalidOrder.total_days).toBe(0);

    const badTargetErrors = validator.validateDefinition([
      { key: 'amount', label: 'Số tiền', type: 'NUMBER', required: true, order: 10 },
      { key: 'start_date', label: 'Từ ngày', type: 'DATE', required: true, order: 20 },
      {
        key: 'total_days',
        label: 'Tổng số ngày',
        type: 'NUMBER',
        required: false,
        order: 30,
        formula: 'DAYS([amount], [start_date])',
      },
    ]);
    expect(badTargetErrors).toContainEqual(expect.objectContaining({
      code: 'INVALID_DAYS_FORMULA_FIELD_TYPE',
    }));
  });

  it('given NUMBER field with validation.step, when validating definition and form data, then enforces step multiples generically without hardcoded keys', () => {
    const fields = [
      {
        key: 'duration_days',
        label: 'Số ngày công tác',
        type: 'NUMBER',
        required: true,
        order: 10,
        validation: { min: 0.5, step: 0.5 },
      },
    ];

    expect(validator.validateDefinition(fields)).toEqual([]);
    expect(validator.validateFormData({ fields }, { duration_days: 1.5 })).toEqual({ valid: true, errors: [] });

    const badStep = validator.validateFormData({ fields }, { duration_days: 1.3 });
    expect(badStep.valid).toBe(false);
    expect(badStep.errors).toContainEqual(expect.objectContaining({
      fieldKey: 'duration_days',
      code: 'STEP',
    }));

    expect(validator.validateDefinition([
      { key: 'bad', label: 'Lỗi', type: 'NUMBER', required: true, order: 10, validation: { step: 0 } },
    ])).toContainEqual(expect.objectContaining({ code: 'INVALID_STEP' }));
  });
});
