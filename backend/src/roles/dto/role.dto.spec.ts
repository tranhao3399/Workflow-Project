import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { UpdateRoleDto } from './role.dto.js';

describe('Role PATCH validation', () => {
  it.each(['key', 'name', 'description', 'permissionKeys', 'isActive'])('given %s null, when validating a role PATCH, then reject with a Vietnamese error', async (key) => {
    const errors = await validate(plainToInstance(UpdateRoleDto, { [key]: null }));
    expect(errors).toHaveLength(1);
    expect(Object.values(errors[0].constraints ?? {}).join(' ')).not.toMatch(/must|should/);
  });
  it('given omitted fields and an empty description, when validating, then allow partial updates and clearing the description', async () => {
    expect(await validate(plainToInstance(UpdateRoleDto, {}))).toEqual([]);
    expect(await validate(plainToInstance(UpdateRoleDto, { description: '' }))).toEqual([]);
  });
  it('given a whitespace name, when validating, then reject an empty role name', async () => {
    expect(await validate(plainToInstance(UpdateRoleDto, { name: '  ' }))).not.toEqual([]);
  });
});
