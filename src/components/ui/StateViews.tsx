import React from 'react';
import { LucideIcon } from 'lucide-react';

interface EmptyStateProps {
  icon: LucideIcon;
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  secondaryActionLabel?: string;
  onSecondaryAction?: () => void;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  icon: Icon,
  title,
  description,
  actionLabel,
  onAction,
  secondaryActionLabel,
  onSecondaryAction,
}) => {
  return (
    <div className="rounded-xl border border-[#D9C5A5] bg-[#FFFDF8] px-6 py-12 text-center">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-[#D9C5A5] bg-[#F7F3EA]">
        <Icon className="h-5 w-5 text-[#B68A50]" />
      </div>
      <h3 className="font-editorial mt-4 text-2xl font-semibold text-[#302C27]">{title}</h3>
      <p className="mx-auto mt-1.5 max-w-md text-sm text-[#8D7B68] leading-relaxed">
        {description}
      </p>
      {(actionLabel || secondaryActionLabel) && (
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          {actionLabel && onAction && (
            <button
              type="button"
              onClick={onAction}
              className="inline-flex items-center gap-2 rounded-lg bg-[#B68A50] px-5 py-2.5 text-sm font-medium text-[#FFFDF8] transition-colors hover:bg-[#9C733E]"
            >
              <span>{actionLabel}</span>
            </button>
          )}
          {secondaryActionLabel && onSecondaryAction && (
            <button
              type="button"
              onClick={onSecondaryAction}
              className="inline-flex items-center gap-2 rounded-lg border border-[#D9C5A5] bg-[#FFFDF8] px-4 py-2.5 text-sm font-medium text-[#302C27] transition-colors hover:bg-[#F7F3EA]"
            >
              <span>{secondaryActionLabel}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};

interface WorkspaceSkeletonProps {
  rows?: number;
}

export const WorkspaceSkeleton: React.FC<WorkspaceSkeletonProps> = ({ rows = 4 }) => {
  return (
    <div
      aria-busy="true"
      aria-label="Updating celebration workspace"
      className="space-y-6 animate-pulse"
    >
      <div className="h-44 rounded-xl border border-[#D9C5A5]/60 bg-[#EAE0CE]/45" />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={i}
            className="h-24 rounded-xl border border-[#D9C5A5]/60 bg-[#FFFDF8]"
          />
        ))}
      </div>
      <div className="rounded-xl border border-[#D9C5A5]/60 bg-[#FFFDF8] p-6 space-y-3">
        {Array.from({ length: rows }).map((_, i) => (
          <div key={i} className="h-10 rounded-lg bg-[#F7F3EA]" />
        ))}
      </div>
    </div>
  );
};
