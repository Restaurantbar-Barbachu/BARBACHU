import React from 'react';

export interface AdminSectionTabItem<T extends string = string> {
  id: T;
  label: string;
  count?: number;
  icon: React.ReactNode;
}

interface AdminSectionTabsProps<T extends string> {
  tabs: ReadonlyArray<AdminSectionTabItem<T>>;
  activeTab: T;
  onSelectTab: (tab: T) => void;
}

function AdminSectionTabsInner<T extends string>({
  tabs,
  activeTab,
  onSelectTab,
}: AdminSectionTabsProps<T>) {
  return (
    <div
      role="tablist"
      aria-label="Secciones de administración"
      className="surface-card flex flex-wrap gap-1.5 p-1.5"
    >
      {tabs.map((tab) => {
        const active = activeTab === tab.id;
        return (
          <button
            key={tab.id}
            role="tab"
            type="button"
            aria-selected={active}
            onClick={() => onSelectTab(tab.id)}
            className={`min-h-[44px] px-3.5 py-2 rounded-inner text-footnote font-semibold transition-[background-color,color,transform] duration-150 active:scale-[0.98] flex items-center gap-2 ${
              active
                ? 'bg-accent text-label-inverse font-bold shadow-md'
                : 'text-label-secondary hover:text-label-primary hover:bg-white/[0.06]'
            }`}
          >
            {tab.icon}
            <span>{tab.label}</span>
            {typeof tab.count === 'number' && (
              <span
                className={`px-1.5 py-0.5 rounded-pill text-caption tabular-nums font-bold ${
                  active ? 'bg-black/15 text-label-inverse' : 'bg-white/10 text-label-primary'
                }`}
              >
                {tab.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export const AdminSectionTabs = React.memo(AdminSectionTabsInner) as <T extends string>(
  props: AdminSectionTabsProps<T>
) => React.ReactElement;
