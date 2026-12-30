import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import "./ContextMenu.css";

export interface ContextMenuItem {
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  danger?: boolean;
}

interface ContextMenuProps {
  label: string;
  /** Where it was asked for, in the window. */
  x: number;
  y: number;
  /** Groups are set apart by a line; empty ones are left out. */
  groups: ContextMenuItem[][];
  onClose: () => void;
}

const EDGE_PX = 8;

/** A menu at the pointer. The arrow keys go through it; a press anywhere else or Escape closes it. */
export function ContextMenu({ label, x, y, groups, onClose }: ContextMenuProps) {
  const menu = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: x, top: y });
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  // Inside the window, whatever its size turns out to be.
  useLayoutEffect(() => {
    const { offsetWidth, offsetHeight } = menu.current!;
    setPosition({
      left: Math.max(EDGE_PX, Math.min(x, window.innerWidth - offsetWidth - EDGE_PX)),
      top: Math.max(EDGE_PX, Math.min(y, window.innerHeight - offsetHeight - EDGE_PX)),
    });
  }, [x, y]);

  useEffect(() => {
    const before = document.activeElement;
    menu.current?.focus({ preventScroll: true });

    const outside = (event: Event) => {
      if (!menu.current?.contains(event.target as Node)) close.current();
    };
    const leave = () => close.current();
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("wheel", outside, true);
    window.addEventListener("resize", leave);
    window.addEventListener("blur", leave);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("wheel", outside, true);
      window.removeEventListener("resize", leave);
      window.removeEventListener("blur", leave);
      // Unless what was chosen has moved the focus itself.
      if (document.activeElement === document.body && before instanceof HTMLElement) before.focus({ preventScroll: true });
    };
  }, []);

  function handleKeyDown(event: KeyboardEvent) {
    // Not for the shortcuts of the page.
    event.stopPropagation();
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      onClose();
      return;
    }

    const items = [...menu.current!.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
    const current = items.indexOf(document.activeElement as HTMLButtonElement);
    const next = { ArrowDown: current + 1, ArrowUp: current < 0 ? items.length - 1 : current - 1, Home: 0, End: items.length - 1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    items[(next + items.length) % items.length]?.focus();
  }

  return createPortal(
    <div
      ref={menu}
      className="context-menu"
      role="menu"
      aria-label={label}
      tabIndex={-1}
      style={position}
      onKeyDown={handleKeyDown}
      onContextMenu={(event) => event.preventDefault()}
    >
      {groups
        .filter((group) => group.length > 0)
        .map((group, index) => (
          <div key={index} className="context-menu__group" role="group">
            {group.map((item) => (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                tabIndex={-1}
                className={item.danger ? "context-menu__item context-menu__item--danger" : "context-menu__item"}
                disabled={item.disabled}
                onClick={() => {
                  onClose();
                  item.onSelect();
                }}
              >
                {item.label}
              </button>
            ))}
          </div>
        ))}
    </div>,
    document.body,
  );
}
