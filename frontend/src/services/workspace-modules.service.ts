import { apiClient } from './api-client'
import type { WorkspaceModule } from '../types/workspace-modules'

export async function getMyWorkspaceModules(): Promise<WorkspaceModule[]> { return apiClient<WorkspaceModule[]>('/workspace-modules/me') }
export async function getWorkspaceModules(): Promise<WorkspaceModule[]> { return apiClient<WorkspaceModule[]>('/workspace-modules') }

export async function updateWorkspaceModules(items: Array<{ moduleKey: string; isEnabled: boolean }>): Promise<WorkspaceModule[]> {
  return apiClient<WorkspaceModule[]>('/workspace-modules', { method: 'PATCH', body: JSON.stringify({ items }) })
}
