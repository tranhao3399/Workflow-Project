import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { BatchUpdateWorkspaceModulesDto } from './batch-update-workspace-modules.dto.js';

describe('Batch workspace configuration validation', () => {
  it('given valid changes, when parsing the batch, then normalize module keys and accept boolean states', async () => {
    const input = plainToInstance(BatchUpdateWorkspaceModulesDto, { items: [{ moduleKey: ' employees ', isEnabled: false }] });
    expect(await validate(input)).toEqual([]);
    expect(input.items[0].moduleKey).toBe('EMPLOYEES');
  });

  it.each([
    {},
    { items: [] },
    { items: [{ moduleKey: 'EMPLOYEES' }] },
    { items: [{ moduleKey: 'EMPLOYEES', isEnabled: 'false' }] },
    { items: [{ moduleKey: '../invalid', isEnabled: true }] },
    { items: [{ moduleKey: 'employees', isEnabled: true }, { moduleKey: 'EMPLOYEES', isEnabled: false }] },
    { items: Array.from({ length: 51 }, (_, index) => ({ moduleKey: `MODULE_${index}`, isEnabled: true })) },
  ])('given malformed batch %j, when validating, then reject it before updating any module', async (data) => {
    expect((await validate(plainToInstance(BatchUpdateWorkspaceModulesDto, data))).length).toBeGreaterThan(0);
  });
});
