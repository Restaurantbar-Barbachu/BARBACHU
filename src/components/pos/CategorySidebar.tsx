import React, { useState } from 'react';
import { ChevronDown, ChevronRight, FolderTree, Layers, Tag } from 'lucide-react';
import { SectionHeader, ToolbarGroup } from '../ui';
import type { CatalogCategoryNode, MainCatalogCategory } from '../../utils/catalogHierarchy';

interface CategorySidebarProps {
  hierarchy: CatalogCategoryNode[];
  selectedCategory: MainCatalogCategory;
  selectedSubcategory: string;
  selectedGroup: string;
  onSelectCategory: (category: MainCatalogCategory) => void;
  onSelectSubcategory: (subcategory: string) => void;
  onSelectGroup: (group: string) => void;
  stationFilter: 'todas' | 'cocina' | 'barra';
  onChangeStationFilter: (station: 'todas' | 'cocina' | 'barra') => void;
  totalCatalogCount: number;
  searchActive?: boolean;
  onClearSearch?: () => void;
}

export const CategorySidebar: React.FC<CategorySidebarProps> = ({
  hierarchy,
  selectedCategory,
  selectedSubcategory,
  selectedGroup,
  onSelectCategory,
  onSelectSubcategory,
  onSelectGroup,
  stationFilter,
  onChangeStationFilter,
  totalCatalogCount,
  searchActive = false,
  onClearSearch,
}) => {
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState<boolean>(false);

  const activeCategoryNode =
    hierarchy.find((cat) => cat.name === selectedCategory) || hierarchy[0] || null;
  const activeSubcategoryNode =
    activeCategoryNode?.subcategories.find((sub) => sub.name === selectedSubcategory) || null;

  const renderTreeNodes = (closeMobileOnPick: boolean) => (
    <div className="space-y-1.5">
      {hierarchy.map((cat) => {
        const isCatActive = !searchActive && selectedCategory === cat.name;
        return (
          <div
            key={cat.id}
            className={`rounded-2xl border transition-colors ${
              isCatActive
                ? 'bg-accent/10 border-accent/45'
                : 'bg-white/[0.02] border-white/[0.06] hover:border-white/15'
            }`}
          >
            <button
              type="button"
              onClick={() => {
                onSelectCategory(cat.name);
                if (searchActive && onClearSearch) onClearSearch();
              }}
              aria-expanded={isCatActive}
              className="w-full min-h-[40px] px-3 py-2 flex items-center justify-between gap-2 text-left"
            >
              <span className="flex items-center gap-2 min-w-0">
                {isCatActive ? (
                  <ChevronDown className="w-3.5 h-3.5 text-accent shrink-0" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 text-[rgba(240,230,211,0.68)] shrink-0" />
                )}
                <span
                  className={`text-xs font-bold truncate ${
                    isCatActive ? 'text-accent-bright' : 'text-label-primary'
                  }`}
                >
                  {cat.name}
                </span>
              </span>
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-mono tabular-nums shrink-0 ${
                  isCatActive
                    ? 'bg-accent text-label-inverse font-bold'
                    : 'bg-white/[0.07] text-[rgba(240,230,211,0.72)]'
                }`}
              >
                {cat.count}
              </span>
            </button>

            {isCatActive && (
              <div className="px-2 pb-2.5 pt-0.5 space-y-1">
                <button
                  type="button"
                  onClick={() => {
                    onSelectSubcategory('Todas');
                    if (closeMobileOnPick) setMobileDrawerOpen(false);
                  }}
                  className={`w-full min-h-[36px] px-2.5 py-1 rounded-xl text-left text-[11px] font-semibold flex items-center justify-between gap-1.5 transition-colors ${
                    selectedSubcategory === 'Todas'
                      ? 'bg-success-surface text-success border border-success/50 font-bold'
                      : 'text-[rgba(240,230,211,0.72)] hover:bg-white/[0.05]'
                  }`}
                >
                  <span className="truncate">Todas las subcategorías</span>
                  <span className="font-mono text-caption tabular-nums opacity-85 shrink-0">{cat.count}</span>
                </button>

                {cat.subcategories.map((sub) => {
                  const isSubActive = selectedSubcategory === sub.name;
                  return (
                    <div key={sub.id} className="space-y-1">
                      <button
                        type="button"
                        onClick={() => {
                          onSelectSubcategory(sub.name);
                          if (closeMobileOnPick && sub.groups.length <= 1) {
                            setMobileDrawerOpen(false);
                          }
                        }}
                        className={`w-full min-h-[36px] px-2.5 py-1 rounded-xl text-left text-[11px] flex items-center justify-between gap-1.5 transition-colors ${
                          isSubActive
                            ? 'bg-success-surface text-success border border-success/50 font-bold'
                            : 'text-[rgba(240,230,211,0.78)] hover:bg-white/[0.05]'
                        }`}
                      >
                        <span className="flex items-center gap-1.5 min-w-0">
                          <Layers className="w-3 h-3 shrink-0 opacity-75" />
                          <span className="truncate">{sub.name}</span>
                        </span>
                        <span className="font-mono text-caption tabular-nums opacity-85 shrink-0">{sub.count}</span>
                      </button>

                      {isSubActive && sub.groups.length > 1 && (
                        <div className="pl-3 ml-2 border-l border-success/30 space-y-1 py-0.5">
                          <button
                            type="button"
                            onClick={() => {
                              onSelectGroup('Todos');
                              if (closeMobileOnPick) setMobileDrawerOpen(false);
                            }}
                            className={`w-full min-h-[34px] px-2 py-1 rounded-lg text-left text-[11px] flex items-center justify-between gap-1 transition-colors ${
                              selectedGroup === 'Todos'
                                ? 'bg-accent text-label-inverse font-bold'
                                : 'text-[rgba(240,230,211,0.72)] hover:bg-white/[0.05]'
                            }`}
                          >
                            <span className="truncate">Todos los grupos</span>
                            <span className="font-mono text-caption tabular-nums shrink-0">{sub.count}</span>
                          </button>

                          {sub.groups.map((grp) => {
                            const isGrpActive = selectedGroup === grp.name;
                            return (
                              <button
                                key={grp.id}
                                type="button"
                                onClick={() => {
                                  onSelectGroup(grp.name);
                                  if (closeMobileOnPick) setMobileDrawerOpen(false);
                                }}
                                className={`w-full min-h-[34px] px-2 py-1 rounded-lg text-left text-[11px] flex items-center justify-between gap-1 transition-colors ${
                                  isGrpActive
                                    ? 'bg-accent text-label-inverse font-bold'
                                    : 'text-[rgba(240,230,211,0.75)] hover:bg-white/[0.05]'
                                }`}
                              >
                                <span className="flex items-center gap-1 min-w-0">
                                  <Tag className="w-2.5 h-2.5 shrink-0 opacity-75" />
                                  <span className="truncate">{grp.name}</span>
                                </span>
                                <span className="font-mono text-caption tabular-nums shrink-0">{grp.count}</span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );

  return (
    <aside aria-label="Navegación de categorías del catálogo" className="w-full md:w-52 lg:w-56 shrink-0">
      {/* Desktop / Tablet Vertical Tree Sidebar */}
      <div className="hidden md:flex flex-col gap-3 p-3.5 surface-card md:sticky md:top-[calc(76px+env(safe-area-inset-top,0px))] max-h-[calc(100dvh-110px)] overflow-y-auto">
        <SectionHeader
          title="Categorías"
          as="h3"
          className="border-b border-separator"
          action={
            <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-pill bg-white/[0.07] text-caption font-mono text-accent-bright tabular-nums shrink-0">
              <FolderTree className="w-3.5 h-3.5 text-accent shrink-0" aria-hidden="true" />
              {totalCatalogCount}
            </span>
          }
        />

        {/* Station quick filter */}
        <ToolbarGroup
          mode="text"
          spacing="compact"
          ariaLabel="Filtro de estación"
          className="w-full"
        >
          {(['todas', 'cocina', 'barra'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => onChangeStationFilter(st)}
              className={`flex-1 min-w-0 min-h-[34px] px-2 py-1 rounded-lg text-caption font-semibold transition-colors truncate ${
                stationFilter === st
                  ? 'bg-accent text-label-inverse font-bold'
                  : 'text-label-secondary hover:text-label-primary'
              }`}
            >
              {st === 'todas' ? 'Todas' : st === 'cocina' ? 'Cocina' : 'Barra'}
            </button>
          ))}
        </ToolbarGroup>

        {renderTreeNodes(false)}
      </div>

      {/* Mobile Compact Collapsible Bar + Quick Category/Subcategory Pills */}
      <div className="md:hidden p-3 surface-card space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setMobileDrawerOpen((prev) => !prev)}
            aria-expanded={mobileDrawerOpen}
            className="flex-1 min-w-0 min-h-[40px] px-3 py-1.5 rounded-xl bg-surface-bg/75 border border-accent/40 flex items-center justify-between gap-2 text-left"
          >
            <span className="flex items-center gap-2 min-w-0">
              <FolderTree className="w-4 h-4 text-accent shrink-0" />
              <span className="text-xs font-bold text-accent-bright truncate">
                {searchActive
                  ? 'Resultados de búsqueda'
                  : `${selectedCategory}${selectedSubcategory !== 'Todas' ? ` › ${selectedSubcategory}` : ''}${
                      selectedGroup !== 'Todos' ? ` › ${selectedGroup}` : ''
                    }`}
              </span>
            </span>
            <ChevronDown
              className={`w-4 h-4 text-accent shrink-0 transition-transform ${
                mobileDrawerOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          <ToolbarGroup
            mode="text"
            spacing="compact"
            ariaLabel="Filtro de estación móvil"
            className="shrink-0"
          >
            {(['todas', 'cocina', 'barra'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => onChangeStationFilter(st)}
                className={`min-h-[36px] px-2 py-1 rounded-lg text-caption font-semibold transition-colors ${
                  stationFilter === st
                    ? 'bg-accent text-label-inverse font-bold'
                    : 'text-label-secondary'
                }`}
              >
                {st === 'todas' ? 'Todo' : st === 'cocina' ? 'Cocina' : 'Barra'}
              </button>
            ))}
          </ToolbarGroup>
        </div>

        {/* Fast 1-tap Categoría & Subcategoría Horizontal Strips */}
        {!searchActive && (
          <div className="space-y-1.5">
            <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
              {hierarchy.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => onSelectCategory(cat.name)}
                  className={`flex-none min-h-[38px] px-3 py-1 rounded-full text-xs font-bold border whitespace-nowrap transition-colors ${
                    selectedCategory === cat.name
                      ? 'bg-accent text-label-inverse border-accent'
                      : 'bg-surface-elevated text-[rgba(240,230,211,0.78)] border-white/15'
                  }`}
                >
                  {cat.name} ({cat.count})
                </button>
              ))}
            </div>

            {activeCategoryNode && activeCategoryNode.subcategories.length > 0 && (
              <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
                <button
                  type="button"
                  onClick={() => onSelectSubcategory('Todas')}
                  className={`flex-none min-h-[34px] px-2.5 py-1 rounded-xl text-[11px] font-bold border whitespace-nowrap transition-colors ${
                    selectedSubcategory === 'Todas'
                      ? 'bg-success-surface text-success border-success/55'
                      : 'bg-white/[0.04] text-[rgba(240,230,211,0.72)] border-white/10'
                  }`}
                >
                  Todas
                </button>
                {activeCategoryNode.subcategories.map((sub) => (
                  <button
                    key={sub.id}
                    type="button"
                    onClick={() => onSelectSubcategory(sub.name)}
                    className={`flex-none min-h-[34px] px-2.5 py-1 rounded-xl text-[11px] font-semibold border whitespace-nowrap transition-colors ${
                      selectedSubcategory === sub.name
                        ? 'bg-success-surface text-success border-success/55 font-bold'
                        : 'bg-white/[0.04] text-[rgba(240,230,211,0.72)] border-white/10'
                    }`}
                  >
                    {sub.name} ({sub.count})
                  </button>
                ))}
              </div>
            )}

            {activeSubcategoryNode && activeSubcategoryNode.groups.length > 1 && (
              <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
                <button
                  type="button"
                  onClick={() => onSelectGroup('Todos')}
                  className={`flex-none min-h-[34px] px-2.5 py-0.5 rounded-lg text-[11px] font-semibold border whitespace-nowrap transition-colors ${
                    selectedGroup === 'Todos'
                      ? 'bg-accent/25 text-accent-bright border-accent'
                      : 'bg-white/[0.03] text-[rgba(240,230,211,0.72)] border-white/10'
                  }`}
                >
                  Todos los grupos
                </button>
                {activeSubcategoryNode.groups.map((grp) => (
                  <button
                    key={grp.id}
                    type="button"
                    onClick={() => onSelectGroup(grp.name)}
                    className={`flex-none min-h-[34px] px-2.5 py-0.5 rounded-lg text-[11px] font-semibold border whitespace-nowrap transition-colors ${
                      selectedGroup === grp.name
                        ? 'bg-accent/25 text-accent-bright border-accent'
                        : 'bg-white/[0.03] text-[rgba(240,230,211,0.72)] border-white/10'
                    }`}
                  >
                    {grp.name} ({grp.count})
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Full Expandable Tree Drawer on Mobile */}
        {mobileDrawerOpen && (
          <div className="pt-2 border-t border-white/10 max-h-72 overflow-y-auto">
            {renderTreeNodes(true)}
          </div>
        )}
      </div>
    </aside>
  );
};
