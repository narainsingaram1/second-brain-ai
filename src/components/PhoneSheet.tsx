import React, { useEffect } from "react";
import { createPortal } from "react-dom";
import { useDragToClose } from "./MobileTabBar";

/** A bottom sheet for the phone layout: drag it down, tap outside, or tap Done to close. Pass "Cancel" where closing leaves things as they were. */
export function PhoneSheet({ title, closeLabel = "Done", onClose, children }: { title: string; closeLabel?: string; onClose: () => void; children: React.ReactNode }) {
  const sheet = useDragToClose(onClose);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    sheet.ref.current?.focus({ preventScroll: true });
    // Going back into a text field would bring the keyboard up again.
    return () => { if (before?.matches("button")) before.focus({ preventScroll: true }); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return createPortal(
    <div className={`msheet-backdrop${sheet.closing ? " is-closing" : ""}`} onClick={sheet.close} role="presentation">
      <div ref={sheet.ref} tabIndex={-1} className={`msheet${sheet.closing ? " is-closing" : ""}`} role="dialog" aria-modal="true" aria-label={title}
        onClick={event => event.stopPropagation()} {...sheet.handlers}>
        <div className="msheet-grabber" aria-hidden="true" />
        <div className="msheet-header">
          <h2>{title}</h2>
          <button type="button" className="msheet-done" onClick={sheet.close}>{closeLabel}</button>
        </div>
        <div className="msheet-scroll">{children}</div>
      </div>
    </div>, document.body);
}

export function SheetRow({ icon: Icon, label, detail, danger, on, disabled, onClick }: {
  icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
  label: string;
  detail?: React.ReactNode;
  danger?: boolean;
  /** Draws a switch showing this state. */
  on?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button type="button" className={`msheet-row is-plain${danger ? " is-danger" : ""}`} disabled={disabled} aria-pressed={on} onClick={onClick}>
      <Icon size={20} strokeWidth={1.8} />
      <span className="msheet-label">{label}</span>
      {detail != null && <span className="msheet-detail">{detail}</span>}
      {on !== undefined && <span className={`msheet-switch${on ? " is-on" : ""}`} aria-hidden="true"><span /></span>}
    </button>
  );
}

/** A row that opens the phone's own picker. */
export function SheetSelect({ icon: Icon, label, value, options, onChange }: {
  icon: React.ComponentType<{ size?: number; strokeWidth?: number }>;
  label: string;
  value: string;
  options: { id: string; label: string }[];
  onChange: (id: string) => void;
}) {
  return (
    <label className="msheet-row is-plain">
      <Icon size={20} strokeWidth={1.8} />
      <span className="msheet-label">{label}</span>
      <span className="msheet-detail">{options.find(option => option.id === value)?.label}</span>
      <select aria-label={label} value={value} onChange={event => onChange(event.target.value)}>
        {options.map(option => <option key={option.id} value={option.id}>{option.label}</option>)}
      </select>
    </label>
  );
}
