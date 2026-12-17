import React, { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { AppShell } from '../src/components/ui/AppShell'
import { SidebarBrand } from '../src/components/ui/SidebarBrand'
import '../src/index.css'
import '../src/App.css'
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
const groups = [
  ['KHÔNG GIAN LÀM VIỆC', ['Tổng quan', 'Theo dõi phiếu']],
  ['BIỂU MẪU & QUY TRÌNH', ['Quản lý biểu mẫu', 'Nhóm biểu mẫu', 'Quản lý quy trình']],
  ['QUẢN TRỊ', ['Nhân viên', 'Phòng ban', 'Chức danh', 'Tài khoản người dùng', 'Vai trò & phân quyền', 'Nhật ký hệ thống', 'Quản lý không gian làm việc']],
] as const
export function Screen() {
  const [collapsed, setCollapsed] = useState(false)
  return <AppShell isSidebarCollapsed={collapsed} topBar={<header className="topbar"><strong>Hệ thống Workflow</strong></header>} sidebar={<>
    <SidebarBrand isCollapsed={collapsed} onToggle={() => setCollapsed((value) => !value)} />
    <nav aria-label="Điều hướng chính">{groups.map(([heading, labels], index) => <React.Fragment key={heading}>
      <p className={`nav-heading ${index ? 'administration-heading' : ''}`}>{heading}</p>
      {labels.map((label) => <button key={label} className={`nav-item ${label === 'Quản lý biểu mẫu' ? 'active' : ''}`} title={label}><svg className="nav-icon" viewBox="0 0 20 20"><path d="M3 3h14v14H3zM3 7h14M7 7v10" fill="none" stroke="currentColor" /></svg><span className="nav-label">{label}</span></button>)}
    </React.Fragment>)}</nav>
  </>}><h1>Quản lý biểu mẫu</h1><section className="surface-card" style={{ padding: 24, minHeight: 1500 }}>Kiểm tra thanh điều hướng khi thay đổi kích thước màn hình.</section></AppShell>
}
const root = createRoot(document.getElementById('root')!)
const check = (condition: unknown, message: string) => { if (!condition) throw new Error(message) }
const settle = (ms = 260) => act(async () => { await new Promise((resolve) => setTimeout(resolve, ms)) })
async function run(interactions: boolean) {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
  window.scrollTo(0, 0)
  await act(async () => root.render(<Screen />))
  await settle()
  const sidebar = document.querySelector<HTMLElement>('.sidebar')!
  const nav = sidebar.querySelector('nav')!
  const last = nav.querySelector<HTMLButtonElement>('button:last-child')!
  const toggle = sidebar.querySelector<HTMLButtonElement>('.sidebar-collapse-toggle')!
  const desktop = innerWidth > 760
  const buttons = [...nav.querySelectorAll<HTMLButtonElement>('.nav-item')]
  function contentFits() {
    for (const button of buttons) {
      const icon = button.querySelector('svg')!.getBoundingClientRect()
      const box = button.getBoundingClientRect()
      check(Math.abs(icon.top + icon.height / 2 - box.top - box.height / 2) < 1, 'Menu icon is not vertically centered')
      if (sidebar.classList.contains('is-collapsed') && desktop) {
        check(Math.abs(icon.left + icon.width / 2 - box.left - box.width / 2) < 1, 'Collapsed icon is not horizontally centered')
      } else {
        const label = button.querySelector<HTMLElement>('.nav-label')!
        check(label.scrollHeight <= label.clientHeight + 1 && label.scrollWidth <= label.clientWidth + 1, 'A menu label is clipped')
      }
    }
    if (desktop && !sidebar.classList.contains('is-collapsed')) {
      const left = buttons[0].querySelector('svg')!.getBoundingClientRect().left
      check(buttons.every((button) => Math.abs(button.querySelector('svg')!.getBoundingClientRect().left - left) < 1), 'Menu icons are misaligned between rows')
      const row = getComputedStyle(buttons[0])
      const brand = getComputedStyle(sidebar.querySelector('.sidebar-brand')!)
      const group = getComputedStyle(sidebar.querySelector('.administration-heading')!)
      check(row.minHeight === '39px', 'Menu height must remain unchanged on short and tall viewports')
      check(row.paddingTop === '7px', 'Menu padding must preserve the original design')
      check(getComputedStyle(nav).rowGap === '3px', 'Menu gap must remain unchanged')
      check(group.marginTop === '14px', 'Function group spacing must preserve the original design')
      check(brand.minHeight === '68px', 'Logo area must preserve the original design')
      check(brand.marginBottom === '14px', 'Logo spacing must remain unchanged')
      check(row.fontSize === '14px', 'Scrolling must not shrink the text')
      check(buttons[0].querySelector('svg')!.getBoundingClientRect().width === 16, 'Scrolling must not shrink icons')
    }
  }
  const white = () => {
    const s = sidebar.getBoundingClientRect()
    const n = nav.getBoundingClientRect()
    check(getComputedStyle(sidebar).backgroundColor === 'rgb(255, 255, 255)', 'Sidebar lost its white background')
    check(n.bottom <= s.bottom + 1 && n.top >= s.top, 'Navigation extends outside its sidebar background')
    if (desktop) check(Math.abs(s.height - innerHeight) < 2, 'Desktop sidebar must match the visible viewport height')
    if (desktop && !sidebar.classList.contains('is-collapsed')) {
      nav.querySelectorAll<HTMLElement>('.nav-heading').forEach((heading) => {
        check(heading.getBoundingClientRect().height >= parseFloat(getComputedStyle(heading).fontSize), 'Navigation headings were compressed or clipped')
      })
    }
  }
  white()
  contentFits()
  check(getComputedStyle(nav, '::-webkit-scrollbar').width === '4px', 'Chromium scrollbar is not 4px wide')
  const overflowing = nav.scrollHeight > nav.clientHeight
  last.scrollIntoView({ block: 'nearest' })
  await settle()
  const item = last.getBoundingClientRect()
  const menu = nav.getBoundingClientRect()
  check(item.bottom <= menu.bottom + 1 && item.top >= menu.top - 1, 'Last menu item cannot be scrolled fully into view')
  check(item.bottom <= innerHeight + 1 && item.top >= 0, 'The final menu item is outside the visible viewport')
  if (desktop) {
    window.scrollTo(0, 400)
    await settle()
    check(Math.abs(sidebar.getBoundingClientRect().top) <= 1, 'Sidebar did not stay pinned while the document scrolled')
    check(toggle.getBoundingClientRect().top >= 0, 'Collapse toggle scrolled out of view')
    window.scrollTo(0, 0)
  }
  window.scrollTo(0, 0)
  await settle(30)
  await act(async () => toggle.click())
  await settle()
  white()
  contentFits()
  if (desktop) check(sidebar.getBoundingClientRect().width < 100, 'Sidebar collapse stopped working')
  const t = toggle.getBoundingClientRect()
  const target = document.elementFromPoint(t.left + t.width / 2, t.top + t.height / 2)
  check(target === toggle || toggle.contains(target), 'Collapsed toggle is clipped or covered')
  await act(async () => toggle.click())
  await settle()
  last.scrollIntoView({ block: 'nearest' })
  await settle()
  white()
  contentFits()
  check(document.documentElement.scrollWidth <= innerWidth + 1, 'Sidebar introduced horizontal page overflow')
  if (interactions && overflowing && desktop) {
    const geometry = () => buttons.map((button) => ({ x: button.getBoundingClientRect().left, width: button.getBoundingClientRect().width }))
    const before = JSON.stringify(geometry())
    nav.scrollTop = 0
    await settle(40)
    check(nav.classList.contains('is-scrolling'), 'Scrolling does not reveal the scrollbar')
    check(getComputedStyle(nav, '::-webkit-scrollbar-thumb').backgroundColor !== 'rgba(0, 0, 0, 0)', 'Scrollbar remains invisible while scrolling')
    await settle(800)
    check(!nav.classList.contains('is-scrolling'), 'Scrolling state does not end')
    check(getComputedStyle(nav, '::-webkit-scrollbar-thumb').backgroundColor === 'rgba(0, 0, 0, 0)', 'Idle scrollbar does not hide')
    check(JSON.stringify(geometry()) === before, 'Scrollbar visibility shifts menu content')
    last.focus()
    await settle(40)
    check(last.matches(':focus-visible'), 'Keyboard focus is not visible')
    check(getComputedStyle(nav, '::-webkit-scrollbar-thumb').backgroundColor !== 'rgba(0, 0, 0, 0)', 'Scrolling to keyboard focus should reveal the scrollbar')
    const focused = last.getBoundingClientRect()
    check(focused.bottom <= nav.getBoundingClientRect().bottom + 1, 'Keyboard cannot reach the final item')
    await settle(800)
    check(getComputedStyle(nav, '::-webkit-scrollbar-thumb').backgroundColor === 'rgba(0, 0, 0, 0)', 'Keyboard focus alone must not keep the idle scrollbar visible')
    last.blur()
  }
  window.scrollTo(0, 0)
  return `PASS ${innerWidth}x${innerHeight} DPR=${devicePixelRatio}: ${desktop ? 'original' : 'responsive'} spacing, uncut labels, aligned icons, 4px stable scrollbar, last item reachable, collapse/expand; overflow=${overflowing}.`
}
function verify(interactions = false) {
  const result = document.getElementById('result')!
  result.dataset.result = 'pending'
  result.textContent = 'Running'
  void run(interactions).then((message) => { result.dataset.result = 'passed'; result.textContent = message }).catch((error: unknown) => { result.dataset.result = 'failed'; result.textContent = String(error) })
}
window.addEventListener('sidebar:verify', (event) => verify(Boolean((event as CustomEvent<{ interactions?: boolean }>).detail?.interactions)))
verify()
