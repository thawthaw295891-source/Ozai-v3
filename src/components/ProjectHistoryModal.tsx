import React, { useEffect, useMemo, useState } from 'react';
import { Clock, FolderOpen, Plus, Search, Trash2, X } from 'lucide-react';
import {
  filterProjectHistory,
  formatClockTimestamp,
  formatDurationClock,
  formatProjectToolLabelMy,
} from '../utils/studioFeatures';
import type { SavedProjectSnapshot, StudioTool } from '../types/studio';

interface ProjectHistoryModalProps {
  isOpen: boolean;
  projects: SavedProjectSnapshot[];
  activeProjectId: string;
  onClose: () => void;
  onOpenProject: (project: SavedProjectSnapshot) => void;
  onDeleteProject: (projectId: string) => void;
  onClearAllProjects?: () => void;
  onSaveCurrentSnapshot: () => void;
}

const TOOL_FILTERS: Array<{ id: 'all' | StudioTool; label: string }> = [
  { id: 'all', label: 'အားလုံး' },
  { id: 'recap', label: 'Movie Recap' },
  { id: 'dubbing', label: 'မြန်မာအသံသွင်း' },
  { id: 'hybrid_pro', label: 'Recap + Dubbing Pro' },
  { id: 'captions', label: 'စာတန်းသီးသန့်' },
];

function formatRelativeDate(epochMs: number): string {
  const d = new Date(epochMs);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} · ${formatClockTimestamp(epochMs).slice(0, 5)}`;
}

export const ProjectHistoryModal: React.FC<ProjectHistoryModalProps> = ({
  isOpen,
  projects,
  activeProjectId,
  onClose,
  onOpenProject,
  onDeleteProject,
  onClearAllProjects,
  onSaveCurrentSnapshot,
}) => {
  const [toolFilter, setToolFilter] = useState<'all' | StudioTool>('all');
  const [query, setQuery] = useState('');

  const filtered = useMemo(
    () => filterProjectHistory(projects, { toolFilter, query }),
    [projects, toolFilter, query]
  );

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="project-history-title"
      data-testid="project-history-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
    >
      <div className="flex max-h-[86vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#0F131C] shadow-2xl">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 border-b border-white/10 px-5 py-4">
          <div className="min-w-0 flex-1">
            <h2 id="project-history-title" className="font-display text-lg font-bold text-slate-100">
              Project မှတ်တမ်း (Project History)
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              ယခင်ပြုလုပ်ထားသော Movie Recap၊ Dubbing၊ Recap Pro နှင့် Caption Project များကို ပြန်ဖွင့်နိုင်သည်
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              data-testid="save-project-snapshot-btn"
              onClick={onSaveCurrentSnapshot}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-500 transition-colors whitespace-nowrap cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5 shrink-0" />
              <span>လက်ရှိ Project သိမ်းမည်</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Project မှတ်တမ်း ပိတ်ရန်"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Filter & Search Bar */}
        <div className="space-y-3 border-b border-white/10 bg-[#090B10]/70 px-5 py-3.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input
              type="search"
              aria-label="Project ရှာဖွေရန်"
              data-testid="project-history-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Project အမည် သို့မဟုတ် ဇာတ်ညွှန်းစာသားဖြင့် ရှာဖွေပါ..."
              className="w-full rounded-xl border border-white/10 bg-[#10141D] py-2.5 pl-9 pr-3.5 text-xs sm:text-sm text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Tool အမျိုးအစား စစ်ထုတ်ရန်">
              {TOOL_FILTERS.map((f) => {
                const active = toolFilter === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    data-testid={`history-filter-${f.id}`}
                    onClick={() => setToolFilter(f.id)}
                    className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      active
                        ? 'bg-blue-600 text-white'
                        : 'bg-white/5 text-slate-400 hover:bg-white/10 hover:text-slate-100'
                    }`}
                  >
                    {f.label}
                  </button>
                );
              })}
            </div>
            <div className="flex items-center gap-3">
              <span className="font-mono-tabular text-xs text-slate-400">
                စုစုပေါင်း {filtered.length} ခု
              </span>
              {projects.length > 0 && onClearAllProjects && (
                <button
                  type="button"
                  data-testid="clear-all-projects-btn"
                  onClick={onClearAllProjects}
                  className="inline-flex items-center gap-1 rounded-lg border border-red-500/35 bg-red-500/10 px-2.5 py-1 text-[11px] font-semibold text-red-300 hover:bg-red-500/20 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Trash2 className="h-3 w-3" />
                  <span>အားလုံးဖျက်မည်</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Project List */}
        <div className="flex-1 overflow-y-auto divide-y divide-white/10 px-5 py-2">
          {filtered.length === 0 ? (
            <div className="py-12 text-center space-y-2" data-testid="project-history-empty">
              <FolderOpen className="mx-auto h-8 w-8 text-slate-500" />
              <div className="text-sm font-semibold text-slate-200">
                {projects.length === 0 ? 'သိမ်းဆည်းထားသော Project မရှိသေးပါ' : 'ရှာဖွေမှုနှင့် ကိုက်ညီသော Project မတွေ့ပါ'}
              </div>
              <p className="mx-auto max-w-md text-xs text-slate-400 leading-relaxed">
                ဗီဒီယိုထည့်သွင်းခြင်း၊ ဇာတ်ညွှန်းပြင်ဆင်ခြင်း သို့မဟုတ် အသံ Setting ပြောင်းလဲလိုက်သည်နှင့် Auto Save စနစ်က ဤနေရာတွင် အလိုအလျောက် သိမ်းဆည်းပေးပါမည်။
              </p>
            </div>
          ) : (
            filtered.map((proj) => {
              const isCurrent = proj.id === activeProjectId;
              return (
                <div
                  key={proj.id}
                  data-testid={`history-item-${proj.id}`}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-3.5"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="truncate text-sm font-semibold text-slate-100">
                        {proj.title}
                      </span>
                      {isCurrent && (
                        <span className="font-mono-tabular text-[11px] font-semibold text-blue-400 shrink-0">
                          · လက်ရှိဖွင့်ထား
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono-tabular text-xs text-slate-400">
                      <span className="text-slate-300">{formatProjectToolLabelMy(proj.tool)}</span>
                      <span aria-hidden="true">·</span>
                      <span>အဆင့် {proj.currentStep} / 6</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatDurationClock(proj.durationSeconds)}</span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3 text-slate-500" aria-hidden="true" />
                        {formatRelativeDate(proj.updatedAt)}
                      </span>
                    </div>
                    {proj.scriptMy.trim() && (
                      <p className="line-clamp-1 text-xs text-slate-500">
                        {proj.scriptMy}
                      </p>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      data-testid={`open-project-${proj.id}`}
                      aria-label={`${proj.title} ကို ပြန်ဖွင့်မည်`}
                      onClick={() => onOpenProject(proj)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-blue-500/40 bg-blue-600/20 px-3 py-2 text-xs font-semibold text-blue-200 hover:bg-blue-600/30 transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      <span>ပြန်ဖွင့်မည်</span>
                    </button>
                    <button
                      type="button"
                      data-testid={`delete-project-${proj.id}`}
                      aria-label={`${proj.title} ကို ဖျက်မည်`}
                      onClick={() => onDeleteProject(proj.id)}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-slate-400 hover:border-red-500/40 hover:bg-red-500/15 hover:text-red-300 transition-colors cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
