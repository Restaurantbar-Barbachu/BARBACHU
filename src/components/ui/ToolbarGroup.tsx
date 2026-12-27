import React, { useEffect } from 'react';

export type ToolbarGroupMode = 'icons' | 'text';
export type ToolbarGroupSpacing = 'compact' | 'regular';

export interface ToolbarGroupProps {
  /** Keeps icon-only controls and text controls in separate logical groups. */
  mode: ToolbarGroupMode;
  spacing?: ToolbarGroupSpacing;
  ariaLabel: string;
  className?: string;
  children: React.ReactNode;
}

interface ToolbarSpacerProps {
  size?: 'fixed' | 'flexible';
  className?: string;
}

function hasVisibleTextContent(node: React.ReactNode): boolean {
  let found = false;
  React.Children.forEach(node, (child) => {
    if (found) return;
    if (typeof child === 'string' && child.trim().length > 0) {
      found = true;
      return;
    }
    if (typeof child === 'number') {
      found = true;
      return;
    }
    if (React.isValidElement<{ children?: React.ReactNode }>(child)) {
      if (child.props.children && hasVisibleTextContent(child.props.children)) {
        found = true;
      }
    }
  });
  return found;
}

function containsSvgOrIcon(node: React.ReactNode): boolean {
  let found = false;
  React.Children.forEach(node, (child) => {
    if (found || !React.isValidElement<{ children?: React.ReactNode; className?: string }>(child)) {
      return;
    }
    const type = child.type;
    if (type === 'svg') {
      found = true;
      return;
    }
    if (typeof type === 'function' || typeof type === 'object') {
      const displayName =
        (type as { displayName?: string; name?: string }).displayName ||
        (type as { name?: string }).name ||
        '';
      if (displayName && /Icon$|lucide/i.test(displayName)) {
        found = true;
        return;
      }
    }
    if (child.props.children && containsSvgOrIcon(child.props.children)) {
      found = true;
    }
  });
  return found;
}

const SPACING_CLASSES: Record<ToolbarGroupSpacing, string> = {
  compact: 'gap-1',
  regular: 'gap-2',
};

const MODE_CLASSES: Record<ToolbarGroupMode, string> = {
  icons:
    'inline-flex items-center p-1 rounded-pill bg-surface-elevated-2/80 border border-separator',
  text: 'inline-flex items-center p-1 rounded-inner bg-surface-grouped/75 border border-separator',
};

/**
 * Logical toolbar group aligned with SwiftUI ToolbarItemGroup guidelines.
 * Enforces separation between icon-only actions (`mode="icons"`, min 44x44px
 * with `aria-label`) and short text actions (`mode="text"`).
 */
const ToolbarGroupBase: React.FC<ToolbarGroupProps> = ({
  mode,
  spacing = 'regular',
  ariaLabel,
  className = '',
  children,
}) => {
  useEffect(() => {
    if (!import.meta.env?.DEV) return;
    React.Children.forEach(children, (child) => {
      if (!React.isValidElement<Record<string, unknown>>(child)) return;
      if (mode === 'icons') {
        if (child.type === 'button' || child.type === 'a') {
          const ariaLabelProp = child.props['aria-label'];
          if (typeof ariaLabelProp !== 'string' || !ariaLabelProp.trim()) {
            console.warn(
              `[ToolbarGroup:${ariaLabel}] Los botones en mode="icons" deben definir aria-label.`
            );
          }
          const cls = typeof child.props.className === 'string' ? child.props.className : '';
          if (!/min-w-\[(44|4[5-9]|[5-9]\d)px\]|w-11|w-12|size-11|size-12/.test(cls)) {
            console.warn(
              `[ToolbarGroup:${ariaLabel}] Los controles en mode="icons" deben tener al menos 44×44px.`
            );
          }
        }
        if (hasVisibleTextContent(child.props.children as React.ReactNode)) {
          console.warn(
            `[ToolbarGroup:${ariaLabel}] No mezcles texto visible dentro de un grupo mode="icons".`
          );
        }
      } else if (mode === 'text') {
        if (containsSvgOrIcon(child.props.children as React.ReactNode)) {
          console.warn(
            `[ToolbarGroup:${ariaLabel}] No mezcles íconos SVG dentro de un grupo mode="text"; sepáralos con ToolbarSpacer.`
          );
        }
      }
    });
  }, [ariaLabel, children, mode]);

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      data-toolbar-mode={mode}
      className={`${MODE_CLASSES[mode]} ${SPACING_CLASSES[spacing]} ${className}`.trim()}
    >
      {children}
    </div>
  );
};

export const ToolbarSpacer: React.FC<ToolbarSpacerProps> = ({
  size = 'fixed',
  className = '',
}) => (
  <span
    aria-hidden="true"
    data-toolbar-spacer={size}
    className={
      size === 'flexible'
        ? `flex-1 min-w-[8px] ${className}`.trim()
        : `inline-block w-2 sm:w-3 shrink-0 ${className}`.trim()
    }
  />
);

export const ToolbarGroup = Object.assign(ToolbarGroupBase, {
  Spacer: ToolbarSpacer,
});
