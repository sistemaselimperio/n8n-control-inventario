"use client";

// Menu "⋯" de acciones secundarias de una fila (borradores, devueltos y tabla de
// comprobantes). Es un boton con menu emergente accesible: role="menu" con
// elementos role="menuitem", flechas para moverse, Escape o un clic afuera lo
// cierran y el foco vuelve al boton. El menu se pinta en un portal al body con
// posicion fija, para que ningun contenedor con overflow lo recorte.

import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as TeclaReact } from "react";
import { createPortal } from "react-dom";

export interface ItemMenu {
  etiqueta: string;
  onSelect: () => void;
  // Accion destructiva: texto en rojo y separada del resto con una linea.
  peligro?: boolean;
}

const ANCHO_MENU = 208;

export function MenuAcciones({ etiqueta, items }: { etiqueta: string; items: ItemMenu[] }) {
  const [abierto, setAbierto] = useState(false);
  const [posicion, setPosicion] = useState<{ top?: number; bottom?: number; left: number } | null>(null);
  const botonRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const idMenu = useId();

  const cerrar = (devolverFoco: boolean) => {
    setAbierto(false);
    if (devolverFoco) botonRef.current?.focus();
  };

  const abrir = () => {
    const caja = botonRef.current?.getBoundingClientRect();
    if (caja) {
      const left = Math.max(8, Math.min(caja.right - ANCHO_MENU, window.innerWidth - ANCHO_MENU - 8));
      // Si abajo no cabe, el menu se abre hacia arriba del boton.
      const abajoLibre = window.innerHeight - caja.bottom;
      const alto = items.length * 44 + 16;
      setPosicion(
        abajoLibre >= alto || caja.top < alto
          ? { top: caja.bottom + 4, left }
          : { bottom: window.innerHeight - caja.top + 4, left },
      );
    }
    setAbierto(true);
  };

  // Al abrir, el foco va al primer elemento.
  useLayoutEffect(() => {
    if (abierto) menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
  }, [abierto, posicion]);

  // Clic afuera, scroll o cambio de tamano cierran el menu.
  useEffect(() => {
    if (!abierto) return;
    const afuera = (ev: MouseEvent) => {
      const destino = ev.target as Node;
      if (menuRef.current?.contains(destino) || botonRef.current?.contains(destino)) return;
      setAbierto(false);
    };
    const cierra = () => setAbierto(false);
    document.addEventListener("mousedown", afuera);
    window.addEventListener("scroll", cierra, true);
    window.addEventListener("resize", cierra);
    return () => {
      document.removeEventListener("mousedown", afuera);
      window.removeEventListener("scroll", cierra, true);
      window.removeEventListener("resize", cierra);
    };
  }, [abierto]);

  if (items.length === 0) return null;

  const alTeclear = (ev: TeclaReact) => {
    if (ev.key === "Escape") {
      ev.stopPropagation();
      cerrar(true);
      return;
    }
    if (ev.key === "Tab") {
      setAbierto(false);
      return;
    }
    if (ev.key !== "ArrowDown" && ev.key !== "ArrowUp" && ev.key !== "Home" && ev.key !== "End") return;
    ev.preventDefault();
    const elementos = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    const actual = elementos.indexOf(document.activeElement as HTMLElement);
    let siguiente = actual;
    if (ev.key === "ArrowDown") siguiente = (actual + 1) % elementos.length;
    else if (ev.key === "ArrowUp") siguiente = (actual - 1 + elementos.length) % elementos.length;
    else if (ev.key === "Home") siguiente = 0;
    else siguiente = elementos.length - 1;
    elementos[siguiente]?.focus();
  };

  return (
    <>
      <button
        ref={botonRef}
        type="button"
        aria-label={etiqueta}
        aria-haspopup="menu"
        aria-expanded={abierto}
        aria-controls={abierto ? idMenu : undefined}
        onClick={() => (abierto ? cerrar(false) : abrir())}
        className="inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted transition-colors duration-150 hover:bg-surface-2 hover:text-ink md:h-9 md:w-9"
      >
        <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="currentColor">
          <circle cx="5" cy="12" r="1.7" />
          <circle cx="12" cy="12" r="1.7" />
          <circle cx="19" cy="12" r="1.7" />
        </svg>
      </button>
      {abierto && posicion
        ? createPortal(
            <div
              ref={menuRef}
              id={idMenu}
              role="menu"
              aria-label={etiqueta}
              onKeyDown={alTeclear}
              style={{ top: posicion.top, bottom: posicion.bottom, left: posicion.left, width: ANCHO_MENU }}
              className="fixed z-50 flex flex-col rounded-lg border border-line bg-surface py-1 shadow-md shadow-brand-night/10"
            >
              {items.map((item, i) => (
                <div key={item.etiqueta} role="none">
                  {item.peligro && i > 0 ? <div aria-hidden className="my-1 h-px bg-line" /> : null}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setAbierto(false);
                      item.onSelect();
                    }}
                    className={`flex min-h-11 w-full cursor-pointer items-center px-3 text-left text-sm transition-colors duration-150 hover:bg-surface-2 focus-visible:outline-offset-[-2px] md:min-h-9 ${
                      item.peligro ? "font-medium text-danger-fg" : "text-soft"
                    }`}
                  >
                    {item.etiqueta}
                  </button>
                </div>
              ))}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
