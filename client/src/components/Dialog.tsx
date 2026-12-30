import { useId, useLayoutEffect, useRef, type FormEvent, type ReactNode } from 'react';
import { useI18n } from '../i18n/index.tsx';
import { ErrorNotice } from './ui.tsx';

interface Props {
  title: string;
  error: unknown;
  busy: boolean;
  submit: string;
  canSubmit?: boolean;
  /** Buttons on the left, such as deleting. */
  extra?: ReactNode;
  onSubmit: () => void;
  onClose: () => void;
  children: ReactNode;
}

/** A form over the page. The browser keeps the focus inside, closes it with Escape and returns the focus to the button that opened it. */
export function FormDialog({ title, error, busy, submit, canSubmit = true, extra, onSubmit, onClose, children }: Props) {
  const { t } = useI18n();
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  // Before the page removes the dialog: a removed one does not return the focus.
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  const save = (e: FormEvent) => {
    e.preventDefault();
    onSubmit();
  };
  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <form onSubmit={save} noValidate>
        <h2 id={id}>{title}</h2>
        <ErrorNotice error={error} />
        {children}
        <div className="form-actions">
          {extra && <div className="form-actions__extra">{extra}</div>}
          <button type="button" className="button button--ghost" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button type="submit" className="button button--primary" disabled={busy || !canSubmit}>
            {busy ? t('common.saving') : submit}
          </button>
        </div>
      </form>
    </dialog>
  );
}
