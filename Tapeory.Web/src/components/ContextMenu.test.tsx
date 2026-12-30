import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ContextMenu } from "./ContextMenu";

function open() {
  const onClose = vi.fn();
  const chosen = vi.fn();
  render(
    <ContextMenu
      label="Label"
      x={5000}
      y={20}
      groups={[[{ label: "Edit", onSelect: () => chosen("edit") }], [], [{ label: "Lock", onSelect: vi.fn(), disabled: true }, { label: "Delete", onSelect: () => chosen("delete") }]]}
      onClose={onClose}
    />,
  );
  return { onClose, chosen, menu: screen.getByRole("menu", { name: "Label" }) };
}

describe("ContextMenu", () => {
  it("stays in the window and leaves out empty groups", () => {
    const { menu } = open();
    expect(menu).toHaveFocus();
    expect(parseFloat(menu.style.left)).toBeLessThan(window.innerWidth);
    expect(screen.getAllByRole("group")).toHaveLength(2);
  });

  it("goes through what can be chosen with the arrow keys", () => {
    const { menu, chosen, onClose } = open();
    const onKeyDown = vi.fn();
    window.addEventListener("keydown", onKeyDown);

    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(screen.getByRole("menuitem", { name: "Edit" })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(screen.getByRole("menuitem", { name: "Delete" })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    fireEvent.click(document.activeElement!);

    expect(chosen.mock.calls).toEqual([["delete"]]);
    expect(onClose).toHaveBeenCalledTimes(1);
    // The arrow keys also move the selected object.
    expect(onKeyDown).not.toHaveBeenCalled();
    window.removeEventListener("keydown", onKeyDown);
  });

  it("closes on Escape and on a press anywhere else", () => {
    const { menu, onClose, chosen } = open();
    fireEvent.pointerDown(menu);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.pointerDown(document.body);
    fireEvent.keyDown(menu, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(chosen).not.toHaveBeenCalled();
  });
});
