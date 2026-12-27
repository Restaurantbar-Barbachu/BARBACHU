import React from 'react';

const LOWERCASE_CONNECTORS = new Set(['de', 'del', 'la', 'y', 'en', 'a']);
const KNOWN_ACRONYMS = new Set(['POS', 'KDS', 'SLA', 'IVA', 'PDF', 'QR']);

function capitalizeWord(word: string): string {
  if (!word) return word;
  return word.charAt(0).toLocaleUpperCase('es-MX') + word.slice(1).toLocaleLowerCase('es-MX');
}

/**
 * Formats a section heading into consistent Spanish Title Case without ALL-CAPS,
 * preserving short connectors (`de`, `del`, `la`, `y`, `en`, `a`) in lowercase
 * (except at the start) and known operational acronyms (`POS`, `KDS`, `SLA`, `IVA`, `PDF`, `QR`).
 */
export function formatSpanishTitleCase(raw: string): string {
  const trimmed = raw.trim().replace(/\s+/g, ' ');
  if (!trimmed) return '';

  return trimmed
    .split(' ')
    .map((token, wordIndex) => {
      // Preserve leading/trailing punctuation while casing core segments (e.g. "(POS)" or "KDS:")
      return token
        .split(/([-–/])/)
        .map((part, segIndex) => {
          if (!part || part === '-' || part === '–' || part === '/') return part;
          const match = part.match(/^([^A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9]*)([A-Za-zÁÉÍÓÚÜÑáéíóúüñ0-9]+)(.*)$/);
          if (!match) return part;
          const [, prefix, core, suffix] = match;
          const upper = core.toUpperCase();
          if (KNOWN_ACRONYMS.has(upper)) {
            return `${prefix}${upper}${suffix}`;
          }
          const lower = core.toLocaleLowerCase('es-MX');
          const isFirstWord = wordIndex === 0 && segIndex === 0;
          if (!isFirstWord && LOWERCASE_CONNECTORS.has(lower)) {
            return `${prefix}${lower}${suffix}`;
          }
          return `${prefix}${capitalizeWord(lower)}${suffix}`;
        })
        .join('');
    })
    .join(' ');
}

export interface SectionHeaderProps {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
  as?: 'h2' | 'h3' | 'h4';
  className?: string;
}

/**
 * Grouped section header using consistent Spanish Title Case typography
 * aligned with SwiftUI / HIG conventions (no forced uppercase) and standard
 * vertical spacing for lists, tables, and forms.
 */
export const SectionHeader: React.FC<SectionHeaderProps> = ({
  title,
  subtitle,
  action,
  as = 'h3',
  className = '',
}) => {
  const Heading = as;
  const formattedTitle = formatSpanishTitleCase(title);

  return (
    <div
      className={`flex flex-wrap items-end justify-between gap-2 pt-1 pb-2 ${className}`.trim()}
    >
      <div className="min-w-0">
        <Heading className="font-serif font-semibold text-headline text-label-primary leading-tight tracking-[-0.01em] truncate">
          {formattedTitle}
        </Heading>
        {subtitle && (
          <p className="text-footnote text-label-secondary mt-0.5 leading-snug">
            {subtitle}
          </p>
        )}
      </div>
      {action && <div className="shrink-0 flex items-center gap-2">{action}</div>}
    </div>
  );
};
