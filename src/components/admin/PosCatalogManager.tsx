import React, { useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  ArrowDown,
  ArrowUp,
  Edit3,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  AuditLogEntry,
  MenuSectionConfig,
  ProductModifierGroup,
  ProductModifierGroupType,
  ProductModifierOption,
} from '../../types';
import { RESTAURANT_MENU_SECTIONS } from '../../data/restaurantMenu';
import { uid } from '../../core';
import {
  fsDeleteMenuSection,
  fsSaveMenuSection,
  fsSeedMenuSections,
  fsSwapMenuSectionOrder,
  sanitizeFirestoreId,
  subscribeAdminMenuSections,
} from '../../lib/firestoreSync';
import {
  getDefaultModifierGroupsForMenuItem,
  normalizeProductModifierGroups,
} from '../../utils/productModifiers';

export const MENU_EMOJI_PRESETS: ReadonlyArray<string> = [
  '🌽',
  '🌭',
  '🍗',
  '🦐',
  '🥩',
  '🍔',
  '🍟',
  '🧀',
  '🧅',
  '🍺',
  '🍻',
  '🍹',
  '🥤',
  '🍋',
  '💧',
  '🔥',
  '🌮',
  '🍋‍🟩',
];

interface ModifierGroupsEditorProps {
  groups: ProductModifierGroup[];
  onChange: (next: ProductModifierGroup[]) => void;
  productKey?: string;
}

export const ModifierGroupsEditor: React.FC<ModifierGroupsEditorProps> = ({
  groups,
  onChange,
  productKey,
}) => {
  const defaultTemplate = productKey
    ? getDefaultModifierGroupsForMenuItem('', productKey)
    : [];

  const handleAddGroup = () => {
    const idx = groups.length + 1;
    const newGroup: ProductModifierGroup = {
      id: `grp-${Date.now().toString(36)}-${idx}`,
      label: idx === 1 ? 'Salsa o Sabor' : `Opción ${idx}`,
      type: 'single_required',
      min: 1,
      max: 1,
      options: [{ id: `opt-1`, name: 'Clásico', priceCents: 0 }],
    };
    onChange([...groups, newGroup]);
  };

  const handleRemoveGroup = (gIdx: number) => {
    onChange(groups.filter((_, i) => i !== gIdx));
  };

  const handleUpdateGroup = (gIdx: number, patch: Partial<ProductModifierGroup>) => {
    onChange(
      groups.map((g, i) => {
        if (i !== gIdx) return g;
        const merged = { ...g, ...patch };
        if (patch.type === 'single_required') {
          merged.min = 1;
          merged.max = 1;
        } else if (patch.type === 'single_optional') {
          merged.min = 0;
          merged.max = 1;
        } else if (patch.type === 'multiple') {
          merged.min = merged.min ?? 0;
          merged.max = Math.max(merged.min, merged.max ?? Math.max(1, merged.options.length));
        }
        return merged;
      })
    );
  };

  const handleAddOption = (gIdx: number) => {
    onChange(
      groups.map((g, i) => {
        if (i !== gIdx) return g;
        const nextOpt: ProductModifierOption = {
          id: `opt-${Date.now().toString(36)}-${g.options.length + 1}`,
          name: '',
          priceCents: 0,
        };
        return { ...g, options: [...g.options, nextOpt] };
      })
    );
  };

  const handleUpdateOption = (
    gIdx: number,
    oIdx: number,
    patch: Partial<ProductModifierOption>
  ) => {
    onChange(
      groups.map((g, i) => {
        if (i !== gIdx) return g;
        return {
          ...g,
          options: g.options.map((o, j) => (j === oIdx ? { ...o, ...patch } : o)),
        };
      })
    );
  };

  const handleRemoveOption = (gIdx: number, oIdx: number) => {
    onChange(
      groups.map((g, i) => {
        if (i !== gIdx) return g;
        return { ...g, options: g.options.filter((_, j) => j !== oIdx) };
      })
    );
  };

  return (
    <div className="p-3.5 rounded-2xl bg-white/[0.03] border border-white/10 space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="font-bold text-[#e8d090] block">
            Modificadores de Carta Digital (Salsas, Sabores, Tamaños)
          </span>
          <span className="text-[11px] text-[rgba(240,230,211,0.65)]">
            El cliente deberá elegir las opciones obligatorias antes de agregar al pedido.
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          {defaultTemplate.length > 0 && groups.length === 0 && (
            <button
              type="button"
              onClick={() => onChange(defaultTemplate)}
              className="min-h-[34px] px-2.5 py-1 rounded-xl bg-[#c8a84b]/15 hover:bg-[#c8a84b]/25 border border-[#c8a84b]/40 text-[#e8d090] font-semibold inline-flex items-center gap-1"
            >
              <Sparkles className="w-3 h-3" />
              <span>Cargar plantilla</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleAddGroup}
            disabled={groups.length >= 8}
            className="min-h-[34px] px-2.5 py-1 rounded-xl bg-[#25d366]/15 hover:bg-[#25d366]/25 border border-[#25d366]/40 text-[#25d366] font-bold inline-flex items-center gap-1 disabled:opacity-40"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Grupo</span>
          </button>
        </div>
      </div>

      {groups.length === 0 ? (
        <p className="text-[11px] text-[rgba(240,230,211,0.58)]">
          Sin modificadores configurados (se agregará directo con cantidad).
        </p>
      ) : (
        <div className="space-y-3">
          {groups.map((grp, gIdx) => (
            <div
              key={grp.id}
              className="p-3 rounded-xl bg-[#0a0a0b]/75 border border-white/10 space-y-2.5"
            >
              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={grp.label}
                  maxLength={60}
                  onChange={(e) => handleUpdateGroup(gIdx, { label: e.target.value })}
                  placeholder="Nombre del grupo (ej. Salsa, Tamaño)"
                  aria-label="Nombre del grupo de modificadores"
                  className="flex-1 min-w-[140px] min-h-[38px] px-2.5 py-1 rounded-lg bg-[#161618] border border-white/10 text-white font-semibold focus:outline-none focus:border-[#c8a84b]"
                />
                <select
                  value={grp.type}
                  onChange={(e) =>
                    handleUpdateGroup(gIdx, { type: e.target.value as ProductModifierGroupType })
                  }
                  aria-label="Regla de selección"
                  className="min-h-[38px] px-2.5 py-1 rounded-lg bg-[#161618] border border-white/10 text-[#e8d090] font-semibold focus:outline-none focus:border-[#c8a84b]"
                >
                  <option value="single_required">Obligatorio (1 opción)</option>
                  <option value="single_optional">Opcional (1 opción)</option>
                  <option value="multiple">Múltiple (varias)</option>
                </select>
                <button
                  type="button"
                  onClick={() => handleRemoveGroup(gIdx)}
                  aria-label={`Eliminar grupo ${grp.label}`}
                  className="w-9 h-9 rounded-lg bg-[#e05252]/15 hover:bg-[#e05252]/30 text-[#e05252] flex items-center justify-center shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>

              {grp.type === 'multiple' && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[10px] text-[rgba(240,230,211,0.65)] mb-0.5">
                      Mínimo
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={20}
                      value={grp.min ?? 0}
                      onChange={(e) =>
                        handleUpdateGroup(gIdx, { min: Math.max(0, Number(e.target.value) || 0) })
                      }
                      className="w-full min-h-[34px] px-2 py-1 rounded-lg bg-[#161618] border border-white/10 text-white tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] text-[rgba(240,230,211,0.65)] mb-0.5">
                      Máximo
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={grp.max ?? Math.max(1, grp.options.length)}
                      onChange={(e) =>
                        handleUpdateGroup(gIdx, { max: Math.max(1, Number(e.target.value) || 1) })
                      }
                      className="w-full min-h-[34px] px-2 py-1 rounded-lg bg-[#161618] border border-white/10 text-white tabular-nums"
                    />
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                {grp.options.map((opt, oIdx) => (
                  <div key={opt.id} className="flex items-center gap-1.5">
                    <input
                      value={opt.name}
                      maxLength={50}
                      onChange={(e) =>
                        handleUpdateOption(gIdx, oIdx, {
                          name: e.target.value,
                          id:
                            sanitizeFirestoreId(e.target.value, `opt-${oIdx + 1}`)
                              .toLowerCase()
                              .slice(0, 48) || opt.id,
                        })
                      }
                      placeholder="Opción (ej. Búfalo, Grande)"
                      className="flex-1 min-h-[36px] px-2.5 py-1 rounded-lg bg-[#161618] border border-white/10 text-white focus:outline-none focus:border-[#c8a84b]"
                    />
                    <div className="flex items-center gap-1 shrink-0">
                      <span className="text-[11px] text-[#e8d090]">+$</span>
                      <input
                        type="number"
                        min={0}
                        step="0.5"
                        value={String((opt.priceCents || 0) / 100)}
                        onChange={(e) =>
                          handleUpdateOption(gIdx, oIdx, {
                            priceCents: Math.max(
                              0,
                              Math.round((Number(e.target.value) || 0) * 100)
                            ),
                          })
                        }
                        aria-label={`Cargo extra para ${opt.name || 'opción'}`}
                        className="w-20 min-h-[36px] px-2 py-1 rounded-lg bg-[#161618] border border-white/10 text-white tabular-nums text-right focus:outline-none focus:border-[#c8a84b]"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveOption(gIdx, oIdx)}
                      disabled={grp.options.length <= 1}
                      aria-label="Quitar opción"
                      className="w-8 h-8 rounded-lg bg-white/[0.06] hover:bg-[#e05252]/25 text-[rgba(240,230,211,0.7)] hover:text-[#e05252] flex items-center justify-center disabled:opacity-30 shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() => handleAddOption(gIdx)}
                  disabled={grp.options.length >= 20}
                  className="text-[11px] font-semibold text-[#c8a84b] hover:text-[#e8d090] py-1 inline-flex items-center gap-1"
                >
                  <Plus className="w-3 h-3" /> Agregar opción a &ldquo;{grp.label || 'grupo'}&rdquo;
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export function sanitizeGroupsForSave(groups: ProductModifierGroup[]): ProductModifierGroup[] {
  return normalizeProductModifierGroups(groups);
}

interface MenuSectionsManagerProps {
  firebaseUser: User | null;
  workspaceOwnerUid: string;
  authorizedEmails: string[];
  actingAdminName: string;
  isAdminAuthorized: boolean;
  sections?: MenuSectionConfig[];
  notify: (msg: string) => void;
}

export const MenuSectionsManager: React.FC<MenuSectionsManagerProps> = ({
  firebaseUser,
  workspaceOwnerUid,
  authorizedEmails,
  actingAdminName,
  isAdminAuthorized,
  sections: sectionsProp,
  notify,
}) => {
  const [localSections, setLocalSections] = useState<MenuSectionConfig[]>([]);
  const [editingSec, setEditingSec] = useState<MenuSectionConfig | null>(null);
  const [isNewSec, setIsNewSec] = useState<boolean>(false);
  const [saving, setSaving] = useState<boolean>(false);
  const [confirmDelete, setConfirmDelete] = useState<MenuSectionConfig | null>(null);

  useEffect(() => {
    if (sectionsProp !== undefined) return;
    const unsub = subscribeAdminMenuSections((list) => {
      setLocalSections(list);
    });
    return unsub;
  }, [sectionsProp]);

  const sections = sectionsProp !== undefined ? sectionsProp : localSections;

  const displaySections: MenuSectionConfig[] =
    sections.length > 0
      ? sections
      : RESTAURANT_MENU_SECTIONS.map((s, idx) => ({
          id: s.id,
          title: s.title,
          part: s.part,
          note: s.note,
          sortOrder: s.sortOrder ?? idx + 1,
          active: true,
        }));

  const handleSeedDefaultSections = async () => {
    if (!isAdminAuthorized || !firebaseUser) {
      notify('Se requiere sesión de Administrador autenticada en Firestore.');
      return;
    }
    setSaving(true);
    try {
      const seedList: MenuSectionConfig[] = RESTAURANT_MENU_SECTIONS.map((s, i) => ({
        id: s.id,
        title: s.title,
        part: s.part,
        note: s.note,
        sortOrder: s.sortOrder ?? i + 1,
        active: true,
      }));
      const audit: AuditLogEntry = {
        id: uid(),
        at: new Date().toISOString(),
        user: actingAdminName,
        action: 'Secciones de carta inicializadas',
        detail: `${seedList.length} secciones predeterminadas sincronizadas`,
      };
      await fsSeedMenuSections(seedList, firebaseUser, audit, authorizedEmails);
      notify('Secciones predeterminadas sincronizadas en Firestore.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error sincronizando secciones.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingSec || !isAdminAuthorized || !firebaseUser) {
      notify('Se requiere autorización de Administrador para guardar secciones.');
      return;
    }
    const cleanTitle = editingSec.title.trim();
    if (!cleanTitle) {
      notify('Ingresa un título para la sección.');
      return;
    }
    const cleanId = sanitizeFirestoreId(
      editingSec.id || `sec-${cleanTitle.toLowerCase()}`,
      'sec'
    ).slice(0, 64);

    const payload: MenuSectionConfig = {
      ...editingSec,
      id: cleanId,
      title: cleanTitle,
    };

    const audit: AuditLogEntry = {
      id: uid(),
      at: new Date().toISOString(),
      user: actingAdminName,
      action: isNewSec ? 'Sección creada en carta' : 'Sección editada en carta',
      detail: `${payload.title} (Orden ${payload.sortOrder} · ${payload.active ? 'Visible' : 'Oculta'})`,
    };

    setSaving(true);
    try {
      await fsSaveMenuSection(payload, firebaseUser, workspaceOwnerUid, audit, authorizedEmails);
      setEditingSec(null);
      notify(`Sección "${payload.title}" guardada.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error guardando sección.');
    } finally {
      setSaving(false);
    }
  };

  const handleMoveOrder = async (index: number, dir: -1 | 1) => {
    if (!isAdminAuthorized || !firebaseUser) {
      notify('Se requiere sesión de Administrador autenticada en Firestore.');
      return;
    }
    const targetIdx = index + dir;
    if (targetIdx < 0 || targetIdx >= displaySections.length) return;
    const a = displaySections[index];
    const b = displaySections[targetIdx];
    const orderA = a.sortOrder || index + 1;
    const orderB = b.sortOrder || targetIdx + 1;
    const nextOrderA = orderA === orderB ? targetIdx + 1 : orderB;
    const nextOrderB = orderA === orderB ? index + 1 : orderA;

    setSaving(true);
    try {
      await fsSwapMenuSectionOrder(
        { ...a, sortOrder: nextOrderA },
        { ...b, sortOrder: nextOrderB },
        firebaseUser,
        {
          id: uid(),
          at: new Date().toISOString(),
          user: actingAdminName,
          action: 'Orden de sección actualizado',
          detail: `${a.title} ↔ ${b.title} (${nextOrderA}/${nextOrderB})`,
        },
        authorizedEmails
      );
      notify('Orden de secciones actualizado.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error reordenando secciones.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteSection = async (sec: MenuSectionConfig) => {
    if (!isAdminAuthorized || !firebaseUser) {
      notify('Se requiere sesión de Administrador.');
      return;
    }
    setSaving(true);
    try {
      await fsDeleteMenuSection(
        sec.id,
        firebaseUser,
        {
          id: uid(),
          at: new Date().toISOString(),
          user: actingAdminName,
          action: 'Sección eliminada de carta',
          detail: `${sec.title} (${sec.id})`,
        },
        authorizedEmails
      );
      setConfirmDelete(null);
      notify(`Sección "${sec.title}" eliminada.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error eliminando sección.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-5 bg-[#161618]/80 backdrop-blur-xl rounded-[22px] border border-white/10">
        <div>
          <h3 className="font-serif font-bold text-lg text-white text-balance">
            Secciones del Menú Digital
          </h3>
          <p className="text-xs text-[rgba(240,230,211,0.72)]">
            Crea, edita, oculta o reordena las secciones que ven tus clientes en la carta pública.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {sections.length === 0 && (
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSeedDefaultSections()}
              className="min-h-[42px] px-4 py-2 rounded-2xl bg-[#c8a84b]/20 hover:bg-[#c8a84b]/30 border border-[#c8a84b]/50 text-[#e8d090] font-bold text-xs disabled:opacity-50"
            >
              Inicializar en Firestore
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setIsNewSec(true);
              setEditingSec({
                id: `sec-${Date.now().toString(36)}`,
                title: '',
                part: '',
                note: '',
                sortOrder: displaySections.length + 1,
                active: true,
              });
            }}
            className="min-h-[42px] px-4 py-2 rounded-2xl bg-[#25d366] hover:bg-[#20b858] text-[#0a0a0b] font-bold text-xs inline-flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>Nueva Sección</span>
          </button>
        </div>
      </div>

      <div className="p-4 rounded-[22px] bg-[#161618]/80 border border-white/10 space-y-2">
        {displaySections.map((sec, idx) => (
          <div
            key={sec.id}
            className="p-3.5 rounded-2xl bg-[#0a0a0b]/70 border border-white/10 flex flex-wrap items-center justify-between gap-3 text-xs"
          >
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[#c8a84b] font-bold tabular-nums">
                  #{sec.sortOrder}
                </span>
                <span className="font-serif font-bold text-base text-white">{sec.title}</span>
                {sec.part && (
                  <span className="text-[11px] text-[rgba(240,230,211,0.68)]">
                    · Encabezado: {sec.part}
                  </span>
                )}
                <span
                  className={`text-[11px] font-bold uppercase ${
                    sec.active ? 'text-[#25d366]' : 'text-[#e05252]'
                  }`}
                >
                  · {sec.active ? 'Visible' : 'Oculta'}
                </span>
              </div>
              {sec.note && (
                <p className="text-[11px] text-[rgba(240,230,211,0.68)] mt-0.5">{sec.note}</p>
              )}
              <p className="text-[10px] font-mono text-[rgba(240,230,211,0.5)] mt-0.5">
                ID: {sec.id}
              </p>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={saving || idx === 0}
                onClick={() => void handleMoveOrder(idx, -1)}
                aria-label={`Subir ${sec.title}`}
                className="w-9 h-9 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-white flex items-center justify-center disabled:opacity-30"
              >
                <ArrowUp className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={saving || idx === displaySections.length - 1}
                onClick={() => void handleMoveOrder(idx, 1)}
                aria-label={`Bajar ${sec.title}`}
                className="w-9 h-9 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-white flex items-center justify-center disabled:opacity-30"
              >
                <ArrowDown className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsNewSec(false);
                  setEditingSec({ ...sec });
                }}
                aria-label={`Editar sección ${sec.title}`}
                className="w-9 h-9 rounded-xl bg-white/[0.06] hover:bg-white/[0.14] text-[#e8d090] flex items-center justify-center border border-white/15"
              >
                <Edit3 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(sec)}
                aria-label={`Eliminar sección ${sec.title}`}
                className="w-9 h-9 rounded-xl bg-[#e05252]/15 hover:bg-[#e05252]/30 text-[#e05252] flex items-center justify-center border border-[#e05252]/30"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        ))}
      </div>

      {editingSec && (
        <div
          className="fixed inset-0 z-50 ios-scrim flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setEditingSec(null)}
        >
          <div
            className="ios-glass-modal max-w-md w-full p-6 space-y-4 text-left"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between pb-3 border-b border-white/10">
              <h3 className="font-serif font-bold text-lg text-white">
                {isNewSec ? 'Nueva Sección del Menú' : 'Editar Sección'}
              </h3>
              <button
                type="button"
                onClick={() => setEditingSec(null)}
                className="w-9 h-9 rounded-full bg-white/[0.06] text-white flex items-center justify-center"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveSection(e)} className="space-y-3 text-xs">
              <div>
                <label className="block text-[rgba(240,230,211,0.72)] mb-1 font-semibold">
                  Título de Sección *
                </label>
                <input
                  required
                  maxLength={80}
                  value={editingSec.title}
                  onChange={(e) => setEditingSec({ ...editingSec, title: e.target.value })}
                  placeholder="Ej. Mariscos, Postres, Promociones"
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#0a0a0b]/80 border border-white/15 text-white font-semibold focus:outline-none focus:border-[#c8a84b]"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[rgba(240,230,211,0.72)] mb-1 font-semibold">
                    Subtítulo de Parte (opcional)
                  </label>
                  <input
                    maxLength={60}
                    value={editingSec.part || ''}
                    onChange={(e) => setEditingSec({ ...editingSec, part: e.target.value })}
                    placeholder="Ej. Cocina / Barra"
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#0a0a0b]/80 border border-white/15 text-white focus:outline-none focus:border-[#c8a84b]"
                  />
                </div>
                <div>
                  <label className="block text-[rgba(240,230,211,0.72)] mb-1 font-semibold">
                    Orden (sortOrder)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={999}
                    value={editingSec.sortOrder}
                    onChange={(e) =>
                      setEditingSec({
                        ...editingSec,
                        sortOrder: Math.max(0, Number(e.target.value) || 0),
                      })
                    }
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#0a0a0b]/80 border border-white/15 text-white tabular-nums focus:outline-none focus:border-[#c8a84b]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[rgba(240,230,211,0.72)] mb-1 font-semibold">
                  Nota breve de sección (opcional)
                </label>
                <input
                  maxLength={160}
                  value={editingSec.note || ''}
                  onChange={(e) => setEditingSec({ ...editingSec, note: e.target.value })}
                  placeholder="Ej. Preparados al momento"
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#0a0a0b]/80 border border-white/15 text-white focus:outline-none focus:border-[#c8a84b]"
                />
              </div>

              <label className="flex items-center gap-2.5 p-3 rounded-xl bg-white/[0.04] border border-white/10 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editingSec.active}
                  onChange={(e) => setEditingSec({ ...editingSec, active: e.target.checked })}
                  className="w-4 h-4 accent-[#c8a84b]"
                />
                <span className="text-white font-semibold">Visible en Menú Digital público</span>
              </label>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingSec(null)}
                  className="min-h-[42px] px-4 rounded-xl text-[rgba(240,230,211,0.72)] hover:text-white"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="min-h-[42px] px-5 rounded-xl bg-[#c8a84b] hover:bg-[#e8d090] text-[#0a0a0b] font-bold disabled:opacity-50"
                >
                  {saving ? 'Guardando...' : 'Guardar Sección'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {confirmDelete && (
        <div
          className="fixed inset-0 z-50 ios-scrim flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          onClick={() => setConfirmDelete(null)}
        >
          <div
            className="ios-glass-modal max-w-sm w-full p-6 space-y-4 text-left border-[#e05252]/40"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="font-serif font-bold text-lg text-white">Eliminar sección</h3>
            <p className="text-xs text-[rgba(240,230,211,0.78)]">
              ¿Eliminar <strong className="text-white">{confirmDelete.title}</strong> de Firestore?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmDelete(null)}
                className="min-h-[42px] px-4 rounded-xl text-xs text-[rgba(240,230,211,0.72)]"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleDeleteSection(confirmDelete)}
                className="min-h-[42px] px-4 rounded-xl bg-[#e05252] text-white text-xs font-bold disabled:opacity-50"
              >
                Eliminar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
