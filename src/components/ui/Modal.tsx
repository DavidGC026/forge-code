import { ReactNode, useEffect, useRef } from 'react';
import { X } from 'lucide-react';

interface ModalProps {
  title: string;
  /** Optional icon rendered to the left of the title. */
  icon?: ReactNode;
  onClose: () => void;
  /** Set while an async action runs to keep the modal from being dismissed. */
  closeDisabled?: boolean;
  /** Tailwind width class for the dialog box (default `w-[520px]`). */
  widthClass?: string;
  /** Content of the bottom action bar; omitted → no footer row. */
  footer?: ReactNode;
  children: ReactNode;
}

/**
 * Generic overlay dialog: dimmed backdrop, header with title/close button,
 * scrollable body and an optional footer. Parents own their open/close state
 * and render the modal conditionally (`{open && <Modal ...>}`).
 */
export default function Modal({
  title,
  icon,
  onClose,
  closeDisabled = false,
  widthClass = 'w-[520px]',
  footer,
  children,
}: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  const close = () => {
    if (!closeDisabled) onClose();
  };

  return (
    <dialog ref={ref} aria-label={title}
      className="m-auto max-w-[calc(100vw-24px)] border-0 bg-transparent p-0 text-forge-text backdrop:bg-black/55"
      onCancel={event => { event.preventDefault(); close(); }}
      onClick={close}
    >
      <div
        className={`${widthClass} max-w-full max-h-[80vh] bg-forge-sidebar border border-forge-border rounded-md shadow-2xl flex flex-col`}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-forge-border">
          <div className="flex items-center gap-2">
            {icon}
            <h2 className="text-forge-text-strong text-sm font-medium">{title}</h2>
          </div>
          <button
            onClick={close}
            className="text-forge-text hover:text-forge-text-strong"
            title="Cerrar" aria-label="Cerrar" disabled={closeDisabled}
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-4 overflow-y-auto space-y-4 sidebar-scroll">
          {children}
        </div>

        {footer && (
          <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-forge-border">
            {footer}
          </div>
        )}
      </div>
    </dialog>
  );
}
