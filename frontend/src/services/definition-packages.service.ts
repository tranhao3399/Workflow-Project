import type { DefinitionPackage, FormPublicationPreview, PublishDefinitionPackageInput } from '../types/workflow'
import { apiClient } from './api-client'
import type { ApiDataResponse } from './api-client'

export async function previewFormPublication(formDefinitionId: string): Promise<FormPublicationPreview | null> {
  return (await apiClient<ApiDataResponse<FormPublicationPreview | null>>('/definition-packages/form-only-preview', {
    method: 'POST',
    body: JSON.stringify({ formDefinitionId }),
  })).data
}

export const publishDefinitionPackage = async (
  input: PublishDefinitionPackageInput,
): Promise<DefinitionPackage> => {
  return (await apiClient<ApiDataResponse<DefinitionPackage>>('/definition-packages/publish', {
    method: 'POST',
    body: JSON.stringify(input),
  })).data
}
