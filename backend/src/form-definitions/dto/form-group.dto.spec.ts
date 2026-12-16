import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { FormGroupIdParamDto, ListFormGroupFormsDto, UpdateFormGroupDto } from './form-group.dto.js';

describe('Group form list validation', () => {
  it('given omitted pagination, when validating the query, then default to the first ten forms', async () => {
    const query = plainToInstance(ListFormGroupFormsDto, {});
    expect(await validate(query)).toEqual([]);
    expect(query).toMatchObject({ page: 1, limit: 10 });
  });

  it('given numeric query strings, when validating pagination, then transform them to numbers', async () => {
    const query = plainToInstance(ListFormGroupFormsDto, { page: '2', limit: '20' });
    expect(await validate(query)).toEqual([]);
    expect(query).toMatchObject({ page: 2, limit: 20 });
  });

  it.each([{ page: '0' }, { page: '1.5' }, { limit: '-1' }, { limit: '101' }, { limit: 'abc' }])(
    'given invalid pagination %j, when validating the query, then reject it', async (input) => {
      expect((await validate(plainToInstance(ListFormGroupFormsDto, input))).length).toBeGreaterThan(0);
    },
  );

  it('given an invalid group id, when validating route parameters, then reject it', async () => {
    expect((await validate(plainToInstance(FormGroupIdParamDto, { id: 'invalid' }))).map((error) => error.property)).toEqual(['id']);
  });
});

describe('Form group PATCH contract', () => {
  it('given omitted fields, when validating a patch, then preserve their absence', async () => {
    const patch = plainToInstance(UpdateFormGroupDto, {});
    expect(await validate(patch)).toEqual([]);
    expect(patch.code).toBeUndefined();
    expect(patch.description).toBeUndefined();
  });

  it.each(['code', 'name', 'description', 'isActive', 'sortOrder'])('given null %s, when validating a patch, then reject it', async (field) => {
    const errors = await validate(plainToInstance(UpdateFormGroupDto, { [field]: null }));
    expect(errors.map((error) => error.property)).toContain(field);
    expect(errors.flatMap((error) => Object.values(error.constraints ?? {})).join(' ')).not.toMatch(/\b(?:must|should)\b/i);
  });

  it.each(['code', 'name'])('given whitespace-only %s, when validating a patch, then reject it', async (field) => {
    const errors = await validate(plainToInstance(UpdateFormGroupDto, { [field]: '   ' }));
    expect(errors.map((error) => error.property)).toContain(field);
  });

  it('given a blank description and valid falsy values, when validating a patch, then allow clearing and retain false/zero', async () => {
    const patch = plainToInstance(UpdateFormGroupDto, { description: '', isActive: false, sortOrder: 0 });
    expect(await validate(patch)).toEqual([]);
    expect(patch).toMatchObject({ description: '', isActive: false, sortOrder: 0 });
  });
});
