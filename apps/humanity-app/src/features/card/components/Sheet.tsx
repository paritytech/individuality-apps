// Copyright 2026 Parity Technologies (UK) Ltd.
// SPDX-License-Identifier: GPL-3.0-or-later

/** The sheet the home lays over itself: the last-day sheet (`CautionSheet`)
 *  and the opt-out's question (`WeeklyGameBlock`). It says a title and a line
 *  and holds the buttons it is given. It never traps: the scrim and Escape
 *  put it away, as a button of its own does.
 *
 *  A modal `<dialog>` supplies the semantics: focus moves in on open, the
 *  home behind goes inert, and focus returns when it closes. Focus lands on
 *  the title rather than the first button, so a screen reader starts with
 *  it and a sheet that opened on its own draws no focus ring. The scrim is
 *  the dialog's backdrop, so a click that lands on the dialog itself landed
 *  there. The rise and the scrim's fade are CSS, with a reduced-motion
 *  path. */
import { useId, useLayoutEffect, useRef, type MouseEvent, type ReactNode } from "react";

import { useCardFaceHidden } from "@shared/hooks/card-face.ts";

export interface SheetProps {
  title: string;
  sub: string;
  /** Above the title. */
  icon?: ReactNode;
  /** The scrim or Escape: put it away. */
  onDismiss: () => void;
  /** The notes and buttons under the line. */
  children: ReactNode;
}

export function Sheet({ title, sub, icon, onDismiss, children }: SheetProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const subId = useId();
  useCardFaceHidden(true);

  // A layout effect, so the cleanup's `close()` runs while the dialog is
  // still in the document: that is what hands focus back to where it was.
  // A plain effect's cleanup runs after React has detached it, and a
  // detached dialog returns focus nowhere.
  useLayoutEffect(() => {
    const element = dialog.current;
    if (element == null) return;
    // A webview without modal dialogs still gets the sheet, just not modal.
    if (typeof element.showModal === "function") element.showModal();
    else element.setAttribute("open", "");
    heading.current?.focus({ preventScroll: true });
    return () => {
      if (typeof element.close === "function") element.close();
      else element.removeAttribute("open");
    };
  }, []);

  const onScrim = (event: MouseEvent<HTMLDialogElement>) => {
    if (event.target === event.currentTarget) onDismiss();
  };

  return (
    <dialog
      ref={dialog}
      className="caution-sheet"
      aria-labelledby={titleId}
      aria-describedby={subId}
      onCancel={(event) => {
        // Escape: put it away through state rather than letting the browser
        // close a dialog React still renders.
        event.preventDefault();
        onDismiss();
      }}
      onClick={onScrim}
    >
      <div className="sheet">
        <div className="sheet-handle" aria-hidden="true" />
        {icon != null && (
          <span className="sheet-icon" aria-hidden="true">
            {icon}
          </span>
        )}
        <h2 className="sheet-title" id={titleId} ref={heading} tabIndex={-1}>
          {title}
        </h2>
        <p className="sheet-sub" id={subId}>
          {sub}
        </p>
        {children}
      </div>
    </dialog>
  );
}
