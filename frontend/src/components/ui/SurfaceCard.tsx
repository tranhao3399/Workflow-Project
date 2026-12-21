import type { ComponentPropsWithoutRef } from 'react'

type SurfaceCardProps = ComponentPropsWithoutRef<'section'>

export function SurfaceCard({ children, className = '', ...props }: SurfaceCardProps) {
  return <section {...props} className={`content-section surface-card ${className}`.trim()}>{children}</section>
}
