import { describe, expect, it } from 'vitest';
import {
  buildDepartmentAncestorMap,
  canActorAccessForm,
} from './form-access-scope.helper.js';

describe('form-access-scope.helper', () => {
  const hqId = '6ae393e29df5d3ba85308106';
  const regionHcmId = '6ae393e29df5d3ba85308107';
  const storeHcm1Id = '6ae393e29df5d3ba85308109';
  const purchasingDeptId = '6ae3317e7be995352491de86';
  const storeManagerPosId = '6b02a1f47b5f4fc90a928001';
  const specialistPosId = '6b02a1f47b5f4fc90a928002';

  const ancestorMap = buildDepartmentAncestorMap([
    { _id: hqId, parentId: null },
    { _id: regionHcmId, parentId: hqId },
    { _id: storeHcm1Id, parentId: regionHcmId },
    { _id: purchasingDeptId, parentId: hqId },
  ]);

  it('given accessScope is ALL or unset, when evaluated for any actor, then access is granted', () => {
    expect(canActorAccessForm(undefined, null, ancestorMap)).toBe(true);
    expect(canActorAccessForm({ accessScope: 'ALL' }, null, ancestorMap)).toBe(true);
  });

  it('given legacy RESTRICTED form with only allowedPositionIds and empty allowedDepartmentIds, when evaluated, then legacy position list is ignored and access is denied', () => {
    const settings = {
      accessScope: 'RESTRICTED',
      allowedDepartmentIds: [],
      allowedPositionIds: [storeManagerPosId],
    };

    expect(
      canActorAccessForm(
        settings,
        { departmentId: storeHcm1Id, workUnitId: storeHcm1Id, positionId: storeManagerPosId },
        ancestorMap,
      ),
    ).toBe(false);
    expect(
      canActorAccessForm(
        settings,
        { departmentId: purchasingDeptId, workUnitId: hqId, positionId: specialistPosId },
        ancestorMap,
      ),
    ).toBe(false);
  });

  it('given RESTRICTED form allowing a region unit, when a store employee under that region checks access, then ancestor match grants access', () => {
    const settings = {
      accessScope: 'RESTRICTED',
      allowedDepartmentIds: [regionHcmId],
    };

    expect(
      canActorAccessForm(
        settings,
        { departmentId: storeHcm1Id, workUnitId: storeHcm1Id, positionId: specialistPosId },
        ancestorMap,
      ),
    ).toBe(true);
    expect(
      canActorAccessForm(
        settings,
        { departmentId: purchasingDeptId, workUnitId: hqId, positionId: specialistPosId },
        ancestorMap,
      ),
    ).toBe(false);
  });
});
