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
  const storeManagerPosCode = 'STORE_MANAGER';
  const specialistPosCode = 'PURCHASING_SPECIALIST';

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

  it('given RESTRICTED form with empty allowedDepartmentIds or empty allowedPositionCodes, when evaluated, then access is denied', () => {
    expect(
      canActorAccessForm(
        {
          accessScope: 'RESTRICTED',
          allowedDepartmentIds: [],
          allowedPositionCodes: [storeManagerPosCode],
        },
        { departmentId: storeHcm1Id, workUnitId: storeHcm1Id, positionCode: storeManagerPosCode },
        ancestorMap,
      ),
    ).toBe(false);

    expect(
      canActorAccessForm(
        {
          accessScope: 'RESTRICTED',
          allowedDepartmentIds: [regionHcmId],
          allowedPositionCodes: [],
        },
        { departmentId: storeHcm1Id, workUnitId: storeHcm1Id, positionCode: storeManagerPosCode },
        ancestorMap,
      ),
    ).toBe(false);
  });

  it('given RESTRICTED form allowing a region unit and a position code, when evaluated, then actor must match both department hierarchy and positionCode', () => {
    const settings = {
      accessScope: 'RESTRICTED',
      allowedDepartmentIds: [regionHcmId],
      allowedPositionCodes: [storeManagerPosCode],
    };

    expect(
      canActorAccessForm(
        settings,
        { departmentId: storeHcm1Id, workUnitId: storeHcm1Id, positionCode: storeManagerPosCode },
        ancestorMap,
      ),
    ).toBe(true);
    expect(
      canActorAccessForm(
        settings,
        { departmentId: storeHcm1Id, workUnitId: storeHcm1Id, positionCode: specialistPosCode },
        ancestorMap,
      ),
    ).toBe(false);
    expect(
      canActorAccessForm(
        settings,
        { departmentId: purchasingDeptId, workUnitId: hqId, positionCode: storeManagerPosCode },
        ancestorMap,
      ),
    ).toBe(false);
  });
});
