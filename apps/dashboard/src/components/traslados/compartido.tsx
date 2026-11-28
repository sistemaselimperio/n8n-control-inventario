"use client";

// Piezas compartidas de las listas de traslados: los manejadores de cada
// comprobante y el armado de sus acciones segun el perfil. Una sola accion
// principal queda visible (Confirmar o Reenviar) y el resto va al menu "⋯".

import type { Comprobante } from "@/lib/api";
import { accionesComprobante, type PerfilTraslados } from "@/lib/traslados";
import type { ItemMenu } from "./MenuAcciones";

// Boton de la accion principal de una fila: verde y compacto.
export const BTN_PRINCIPAL =
  "inline-flex min-h-11 cursor-pointer items-center justify-center rounded-md bg-ok px-3 text-sm font-semibold text-ok-on transition-colors duration-150 hover:bg-ok-hover disabled:opacity-50 md:min-h-9";
// Boton secundario compacto (por ejemplo "Corregir y reenviar").
export const BTN_SECUNDARIO =
  "inline-flex min-h-11 cursor-pointer items-center justify-center rounded-md border border-line-strong bg-surface px-3 text-sm font-medium text-ink transition-colors duration-150 hover:bg-surface-2 disabled:opacity-50 md:min-h-9";
// Accion principal de una fila de la tabla: borde verde y texto verde, sin
// relleno, para que una columna llena de "Confirmar" no tape el resto de la
// pagina (el verde solido queda para "Subir PDF" y "Enviar").
export const BTN_FILA =
  "inline-flex min-h-11 cursor-pointer items-center justify-center rounded-md border border-ok/60 bg-surface px-3 text-sm font-semibold text-ok-fg transition-colors duration-150 hover:bg-ok/10 disabled:opacity-50 md:min-h-9";
// Enlace de texto pequeño y gris dentro de una fila.
export const ENLACE_GRIS =
  "cursor-pointer text-[13px] text-muted underline-offset-2 hover:text-ink hover:underline";

export interface ManejadoresComprobante {
  onHistorial: (c: Comprobante) => void;
  onConfirmar: (c: Comprobante) => void;
  onDevolver: (c: Comprobante) => void;
  onReenviar: (c: Comprobante) => void;
  onEliminar: (c: Comprobante) => void;
}

export interface AccionPrincipal {
  etiqueta: string;
  onClick: () => void;
}

// Acciones de un comprobante: solo las que su perfil puede usar (ver
// accionesComprobante en lib/traslados.ts). `principal` es la unica visible;
// `menu` lleva lo demas, con Eliminar al final y en rojo.
export function armarAcciones(
  perfil: PerfilTraslados,
  c: Comprobante,
  m: ManejadoresComprobante,
  {
    etiquetaReenviar = "Reenviar",
    etiquetaEliminar = "Eliminar",
    incluirDevolver = true,
  }: { etiquetaReenviar?: string; etiquetaEliminar?: string; incluirDevolver?: boolean } = {},
): { principal: AccionPrincipal | null; menu: ItemMenu[] } {
  const a = accionesComprobante(perfil, c);
  let principal: AccionPrincipal | null = null;
  if (a.confirmar) principal = { etiqueta: "Confirmar", onClick: () => m.onConfirmar(c) };
  else if (a.reenviar) principal = { etiqueta: etiquetaReenviar, onClick: () => m.onReenviar(c) };

  const menu: ItemMenu[] = [];
  if (a.historial) menu.push({ etiqueta: "Historial", onSelect: () => m.onHistorial(c) });
  if (a.devolver && incluirDevolver) menu.push({ etiqueta: "Devolver", onSelect: () => m.onDevolver(c) });
  if (a.eliminar) menu.push({ etiqueta: etiquetaEliminar, onSelect: () => m.onEliminar(c), peligro: true });
  return { principal, menu };
}
