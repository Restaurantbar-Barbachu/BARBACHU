import React from 'react';

interface IconButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label'> {
  /** Mandatory accessible label enforced at the TypeScript level. */
  'aria-label': string;
  variant?: 'default' | 'accent' | 'danger' | 'ghost';
  shape?: 'circle' | 'rounded';
}

const VARIANT_CLASSES: Record<NonNullable<IconButtonProps['variant']>, string> = {
  default: 'bg-surface-elevated-2 hover:bg-white/[0.12] border border-separator text-label-primary',
  accent: 'bg-accent/15 hover:bg-accent border border-accent/35 text-accent-bright hover:text-label-inverse',
  danger: 'bg-danger/15 hover:bg-danger border border-danger/30 text-danger hover:text-white',
  ghost: 'bg-transparent hover:bg-white/[0.08] border border-transparent text-label-secondary hover:text-label-primary',
};

/**
 * Icon-only button requiring an explicit aria-label and guaranteeing a minimum
 * 44x44px hit target for touch accessibility.
 */
export const IconButton: React.FC<IconButtonProps> = ({
  variant = 'default',
  shape = 'circle',
  type = 'button',
  className = '',
  children,
  ...props
}) => {
  const shapeClass = shape === 'circle' ? 'rounded-pill' : 'rounded-inner';
  return (
    <button
      type={type}
      className={`min-w-[44px] min-h-[44px] inline-flex items-center justify-center shrink-0 touch-manipulation active:scale-[0.95] transition-[background-color,border-color,color,transform] duration-150 focus-visible:outline-2 focus-visible:outline-accent-bright focus-visible:outline-offset-2 disabled:opacity-45 disabled:cursor-not-allowed ${shapeClass} ${VARIANT_CLASSES[variant]} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
};
