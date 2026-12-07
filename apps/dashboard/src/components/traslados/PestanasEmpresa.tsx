"use client";

// Pestanas por empresa de /traslados: todo lo que hay debajo (borradores,
// devueltos, comprobantes y cifras) se filtra por la empresa elegida, y asi
// nunca se mezclan. Cada pestana lleva una insignia con sus borradores mas sus
// pendientes. Se manejan como el patron de pestanas (tablist/tab) y con las
// flechas se pasa de una a otra.

import { type KeyboardEvent } from "react";

export interface OpcionEmpresa {
  valor: string;
  texto: string;
  // Borradores + pendientes de la empresa; undefined mientras carga.
  conteo?: number;
}

export function PestanasEmpresa({
  opciones,
  valor,
  onCambio,
}: {
  opciones: OpcionEmpresa[];
  valor: string;
  onCambio: (v: string) => void;
}) {
  const alTeclear = (ev: KeyboardEvent<HTMLButtonElement>, indice: number) => {
    const paso = ev.key === "ArrowRight" ? 1 : ev.key === "ArrowLeft" ? -1 : 0;
    if (paso === 0) return;
    ev.preventDefault();
    const siguiente = opciones[(indice + paso + opciones.length) % opciones.length];
    onCambio(siguiente.valor);
    const hermanos = ev.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    hermanos?.[(indice + paso + opciones.length) % opciones.length]?.focus();
  };

  return (
    <div role="tablist" aria-label="Empresas" className="flex gap-1 overflow-x-auto border-b border-line">
      {opciones.map((o, i) => {
        const activa = o.valor === valor;
        return (
          <button
            key={o.valor}
            type="button"
            role="tab"
            aria-selected={activa}
            tabIndex={activa ? 0 : -1}
            onClick={() => onCambio(o.valor)}
            onKeyDown={(ev) => alTeclear(ev, i)}
            className={`-mb-px inline-flex min-h-11 cursor-pointer items-center gap-2 whitespace-nowrap border-b-2 px-3 text-sm transition-colors duration-150 ${
              activa
                ? "border-ok font-semibold text-ink"
                : "border-transparent font-medium text-muted hover:border-line-strong hover:text-ink"
            }`}
          >
            {o.texto}
            {o.conteo ? (
              <span
                className={`min-w-5 rounded-full px-1.5 text-center text-xs font-semibold tabular-nums ${
                  activa ? "bg-ok-soft text-ink" : "bg-surface-2 text-muted"
                }`}
              >
                {o.conteo}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
