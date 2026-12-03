import type { DefinitionPackage, PublishDefinitionPackageInput } from '../types/workflow'
import { apiClient } from './api-client'
import type { ApiDataResponse } from './api-client'

export type DefinitionPackageAction = 'publish'

export const publishDefinitionPackage = async (
  input: PublishDefinitionPackageInput,
): Promise<DefinitionPackage> => {
  return (await apiClient<ApiDataResponse<DefinitionPackage>>('/definition-packages/publish', {
    method: 'POST',
    body: JSON.stringify(input),
  })).data
}
