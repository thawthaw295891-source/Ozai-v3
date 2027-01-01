import React from 'react';
import { Coins, Image as ImageIcon } from 'lucide-react';

interface HeaderBarProps {
  credits: number;
  projectCount?: number;
  isThumbnailStudioActive?: boolean;
  onOpenThumbnailStudio?: () => void;
  onOpenCredits: () => void;
  onOpenDeployGuide: () => void;
  onOpenHistory: () => void;
  onGoHome: () => void;
}

export const HeaderBar: React.FC<HeaderBarProps> = ({
  credits,
  projectCount = 0,
  isThumbnailStudioActive = false,
  onOpenThumbnailStudio,
  onOpenCredits,
  onOpenDeployGuide,
  onOpenHistory,
  onGoHome,
}) => {
  return (
    <header className="sticky top-0 z-40 border-b border-white/10 bg-[#090B10]/85 backdrop-blur-xl">
      <div className="mx-auto flex max-w-[1280px] items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
        <button
          type="button"
          onClick={onGoHome}
          className="font-display text-base sm:text-lg font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0 hover:text-blue-400 transition-colors cursor-pointer"
        >
          AlphaRecap Studio
        </button>

        <nav
          aria-label="အဓိက လမ်းညွှန်"
          className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-400"
        >
          <button
            type="button"
            onClick={onGoHome}
            className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              !isThumbnailStudioActive ? 'text-slate-100' : 'hover:text-slate-100'
            }`}
          >
            စတူဒီယို
          </button>
          {onOpenThumbnailStudio && (
            <button
              type="button"
              data-testid="nav-thumbnail-studio-btn"
              onClick={onOpenThumbnailStudio}
              className={`transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isThumbnailStudioActive ? 'text-blue-400 font-semibold' : 'hover:text-slate-100'
              }`}
            >
              Thumbnail Studio
            </button>
          )}
          <button
            type="button"
            data-testid="nav-history-btn"
            onClick={onOpenHistory}
            className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {projectCount > 0 ? `Project မှတ်တမ်း (${projectCount})` : 'Project မှတ်တမ်း'}
          </button>
          <button
            type="button"
            onClick={onOpenCredits}
            className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            KBZPay / PromptPay ခရက်ဒစ်
          </button>
          <button
            type="button"
            onClick={onOpenDeployGuide}
            className="hover:text-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Deploy လမ်းညွှန်
          </button>
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          {onOpenThumbnailStudio && (
            <button
              type="button"
              data-testid="mobile-nav-thumbnail-studio-btn"
              onClick={onOpenThumbnailStudio}
              aria-label="Thumbnail Studio ဖွင့်ရန်"
              className={`md:hidden inline-flex items-center gap-1 rounded-lg border px-2.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isThumbnailStudioActive
                  ? 'border-blue-500 bg-blue-600/25 text-blue-100'
                  : 'border-white/15 bg-white/5 text-slate-200 hover:bg-white/10'
              }`}
            >
              <ImageIcon className="h-3.5 w-3.5 shrink-0 text-blue-400" aria-hidden="true" />
              <span>Thumb</span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenCredits}
            aria-label={`ခရက်ဒစ် ဝယ်ယူရန် (${credits} Credits)`}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-3 sm:px-3.5 py-2 text-xs sm:text-sm font-semibold text-white blue-glow-cta hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Coins className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="font-mono-tabular">{credits}</span>
            <span className="hidden sm:inline">ခရက်ဒစ် ဝယ်ယူရန်</span>
          </button>
        </div>
      </div>
    </header>
  );
};
