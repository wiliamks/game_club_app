import React, { useEffect } from 'react';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';

interface NotificationToastProps {
  message: string;
  variant: 'success' | 'error';
  onClose: () => void;
  duration?: number;
}

export const NotificationToast: React.FC<NotificationToastProps> = ({
  message,
  variant,
  onClose,
  duration = 5000,
}) => {
  useEffect(() => {
    if (!message) return;

    const timeout = window.setTimeout(onClose, duration);
    return () => window.clearTimeout(timeout);
  }, [message, onClose, duration]);

  if (!message) return null;

  const isError = variant === 'error';

  return (
    <div
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? 'assertive' : 'polite'}
      className="fixed bottom-20 right-4 z-[80] flex w-auto max-w-[calc(100vw-2rem)] items-start gap-3 rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-4 shadow-2xl shadow-slate-950/20 sm:bottom-6 sm:right-6 sm:max-w-sm"
    >
      <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
        isError
          ? 'bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400'
          : 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400'
      }`}>
        {isError ? <AlertCircle className="h-5 w-5" /> : <CheckCircle2 className="h-5 w-5" />}
      </div>

      <p className="min-w-0 flex-1 pt-1 text-sm font-semibold leading-relaxed text-slate-700 dark:text-slate-200">
        {message}
      </p>

      <button
        type="button"
        onClick={onClose}
        aria-label="Close notification"
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
};
