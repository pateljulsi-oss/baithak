import React from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { useBaithak } from '../../context/BaithakContext';

export const ToastContainer: React.FC = () => {
  const { toasts, dismissToast } = useBaithak();
  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="fixed bottom-4 right-4 z-50 flex w-[calc(100vw-2rem)] max-w-sm flex-col gap-2.5 sm:bottom-6 sm:right-6 no-print"
    >
      {toasts.map((toast) => {
        const accentTone =
          toast.type === 'success'
            ? 'border-[#2E6B4E]/35'
            : toast.type === 'warning' || toast.type === 'error'
            ? 'border-[#A93B32]/40'
            : 'border-[#B68A50]/50';

        const icon =
          toast.type === 'success' ? (
            <CheckCircle2 className="h-4 w-4 text-[#2E6B4E] shrink-0 mt-0.5" />
          ) : toast.type === 'warning' || toast.type === 'error' ? (
            <AlertCircle className="h-4 w-4 text-[#A93B32] shrink-0 mt-0.5" />
          ) : (
            <Info className="h-4 w-4 text-[#B68A50] shrink-0 mt-0.5" />
          );

        return (
          <div
            key={toast.id}
            role="status"
            className={`flex items-start gap-3 rounded-xl border ${accentTone} bg-[#FFFDF8] px-4 py-3.5 shadow-md transition-all duration-150`}
          >
            {icon}
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-[#302C27]">{toast.title}</p>
              {toast.description && (
                <p className="mt-0.5 text-xs text-[#8D7B68] leading-relaxed">
                  {toast.description}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              aria-label="Dismiss notification"
              className="rounded-lg p-1.5 text-[#8D7B68] hover:bg-[#F7F3EA] hover:text-[#302C27] focus-visible:outline-2 focus-visible:outline-[#B68A50]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
};
