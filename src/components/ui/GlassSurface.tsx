import React from 'react';

export type GlassSurfaceVariant = 'nav' | 'toolbar' | 'overlay' | 'sheet';

export type GlassSurfaceProps<E extends React.ElementType = 'div'> = {
  /** Strictly reserved for floating navigation, toolbars, overlays, and sheets. */
  variant: GlassSurfaceVariant;
  /** Polymorphic element tag (defaults to 'div'). */
  as?: E;
  className?: string;
  children?: React.ReactNode;
} & Omit<React.ComponentPropsWithoutRef<E>, 'as' | 'variant' | 'className' | 'children'>;

const VARIANT_CLASSES: Record<GlassSurfaceVariant, string> = {
  nav: [
    'glass-surface',
    'bg-surface-glass backdrop-blur-2xl',
    'border border-separator-strong',
    'shadow-[0_14px_38px_rgba(0,0,0,0.54),inset_0_1px_0_rgba(255,255,255,0.14)]',
    'pl-[env(safe-area-inset-left,0px)] pr-[env(safe-area-inset-right,0px)]',
  ].join(' '),
  toolbar: [
    'glass-surface',
    'bg-surface-glass backdrop-blur-2xl',
    'border border-separator-strong',
    'shadow-[0_12px_32px_rgba(0,0,0,0.44),inset_0_1px_0_rgba(255,255,255,0.14)]',
    'pl-[env(safe-area-inset-left,0px)] pr-[env(safe-area-inset-right,0px)]',
  ].join(' '),
  overlay: ['glass-surface', 'ios-glass-modal'].join(' '),
  sheet: [
    'glass-surface',
    'bg-surface-glass-deep backdrop-blur-2xl',
    'border-t border-separator-strong rounded-t-sheet',
    'shadow-[0_-10px_38px_rgba(0,0,0,0.52),inset_0_1px_0_rgba(255,255,255,0.14)]',
    'pl-[env(safe-area-inset-left,0px)] pr-[env(safe-area-inset-right,0px)]',
    'pb-[env(safe-area-inset-bottom,0px)]',
  ].join(' '),
};

/**
 * Translucent Liquid Glass surface reserved exclusively for navigation bars,
 * toolbars, modals/overlays, and bottom sheets — never for repetitive content cards.
 * Automatically falls back to a solid opaque surface when
 * `prefers-reduced-transparency: reduce` is enabled.
 */
export function GlassSurface<E extends React.ElementType = 'div'>({
  variant,
  as,
  className = '',
  children,
  ...rest
}: GlassSurfaceProps<E>) {
  const Component = (as || 'div') as React.ElementType;
  return (
    <Component
      data-glass-variant={variant}
      className={`${VARIANT_CLASSES[variant]} ${className}`.trim()}
      {...rest}
    >
      {children}
    </Component>
  );
}
