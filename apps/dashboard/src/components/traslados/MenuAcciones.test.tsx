import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { MenuAcciones } from "./MenuAcciones";

const montar = (onSelect = vi.fn()) =>
  render(
    <div>
      <button type="button">afuera</button>
      <MenuAcciones
        etiqueta="Más acciones para FV 1"
        items={[
          { etiqueta: "Historial", onSelect },
          { etiqueta: "Eliminar", onSelect: vi.fn(), peligro: true },
        ]}
      />
    </div>,
  );

describe("MenuAcciones", () => {
  it("abre el menu con el primer elemento enfocado y marca aria-expanded", async () => {
    montar();
    const boton = screen.getByRole("button", { name: "Más acciones para FV 1" });
    expect(boton).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(boton);
    expect(boton).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Historial" })).toHaveFocus();
  });

  it("elegir un elemento llama al manejador y cierra el menu", async () => {
    const onSelect = vi.fn();
    montar(onSelect);
    await userEvent.click(screen.getByRole("button", { name: "Más acciones para FV 1" }));
    await userEvent.click(screen.getByRole("menuitem", { name: "Historial" }));
    expect(onSelect).toHaveBeenCalledOnce();
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("Escape lo cierra y devuelve el foco al boton", async () => {
    montar();
    const boton = screen.getByRole("button", { name: "Más acciones para FV 1" });
    await userEvent.click(boton);
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(boton).toHaveFocus();
  });

  it("las flechas mueven el foco y un clic afuera lo cierra", async () => {
    montar();
    await userEvent.click(screen.getByRole("button", { name: "Más acciones para FV 1" }));
    await userEvent.keyboard("{ArrowDown}");
    expect(screen.getByRole("menuitem", { name: "Eliminar" })).toHaveFocus();
    await userEvent.click(screen.getByRole("button", { name: "afuera" }));
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("sin elementos no pinta nada", () => {
    render(<MenuAcciones etiqueta="x" items={[]} />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
