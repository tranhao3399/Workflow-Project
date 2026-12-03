import markPath from '../assets/nexasport-mark.png'
import wordmarkPath from '../assets/nexasport-wordmark.png'
import type { GeneralSystemSettings } from '../types/settings'
import { setSystemDateFormat } from '../utils/formatters'

export const brandConfig = {
  companyName: 'NexaSport',
  companyTagline: 'SPORTS ENTERPRISE',
  systemName: 'Hệ thống Workflow',
  sidebarSystemName: 'Workflow',
  systemDescription: 'Hệ thống quản lý quy trình và phê duyệt điện tử.',
  markPath,
  wordmarkPath,
}

export function applyGeneralBrandSettings(general?: Partial<GeneralSystemSettings>): void {
  if (!general) return
  if (general.companyName?.trim()) {
    brandConfig.companyName = general.companyName.trim()
  }
  if (general.systemName?.trim()) {
    const sys = general.systemName.trim()
    brandConfig.sidebarSystemName = sys
    brandConfig.systemName = sys.toLowerCase().startsWith('hệ thống') ? sys : `Hệ thống ${sys}`
  }
  if (general.companyTagline !== undefined && general.companyTagline.trim()) {
    brandConfig.companyTagline = general.companyTagline.trim()
  }
  setSystemDateFormat('dd/MM/yyyy')
  if (typeof document !== 'undefined') {
    document.title = `${brandConfig.companyName} · ${brandConfig.sidebarSystemName}`
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('workflow:brand-updated'))
  }
}
