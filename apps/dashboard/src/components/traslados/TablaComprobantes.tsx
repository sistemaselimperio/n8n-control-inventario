"use client";

// Tabla principal de comprobantes (escritorio) / tarjetas (celular). Es el
// mismo DOM: en celular cada fila se vuelve una tarjeta con la misma jerarquia
// (numero y estado arriba, punto · movimiento · fecha en gris, responsable y la
// accion principal con el menu "⋯").

import type { Comprobante } from "@/lib/api";
import { etiquetaEstado, fechaCorta, TONO_ESTADO, type PerfilTraslados } from "@/lib/traslados";
import { Pildora } from "@/components/ui";
import { armarAcciones, BTN_FILA, ENLACE_GRIS, type ManejadoresComprobante } from "./compartido";
import { MenuAcciones } from "./MenuAcciones";

const COLUMNAS = ["Número", "Punto", "Movimiento", "Estado", "Responsable", "Fecha", "Acciones"];

const TD = "md:px-4 md:py-2.5 md:align-middle";

export function TablaComprobantes({
  items,
  perfil,
  onVerPdf,
  onVerFirma,
  ...manejadores
}: {
  items: Comprobante[];
  perfil: PerfilTraslados;
  onVerPdf: (c: Comprobante) => void;
  onVerFirma: (c: Comprobante) => void;
} & ManejadoresComprobante) {
  return (
    <table aria-label="Comprobantes" className="w-full text-left text-sm max-md:block">
      <thead className="border-b border-line text-xs text-muted max-md:hidden">
        <tr>
          {COLUMNAS.map((c) => (
            <th key={c} className={`px-4 py-2.5 font-normal ${c === "Acciones" ? "text-right" : ""}`}>
              {c}
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="md:divide-y md:divide-line max-md:flex max-md:flex-col max-md:gap-3 max-md:p-3">
        {items.map((c) => {
          const { principal, menu } = armarAcciones(perfil, c, manejadores);
          const movimiento = c.tipo === "salida" ? { flecha: "↑", texto: "Salida" } : { flecha: "↓", texto: "Ingreso" };
          return (
            <tr
              key={c.id}
              className="max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-y-1.5 max-md:rounded-xl max-md:border max-md:border-line max-md:bg-surface max-md:p-3"
            >
              <td className={`${TD} max-md:order-1 max-md:basis-[calc(100%-7rem)]`}>
                <span className="flex flex-col">
                  <span className="cifra font-semibold text-ink">{c.numero}</span>
                  {c.pdf_url ? (
                    <button
                      type="button"
                      onClick={() => onVerPdf(c)}
                      aria-label={`Ver PDF de ${c.numero}`}
                      className={`${ENLACE_GRIS} w-fit text-left`}
                    >
                      PDF
                    </button>
                  ) : null}
                </span>
              </td>
              <td className={`${TD} max-md:order-3 max-md:text-[13px] max-md:text-muted`}>
                <span className="flex flex-col">
                  <span className="text-ink max-md:text-muted">{c.punto_nombre ?? "—"}</span>
                  {c.punto_codigo ? <span className="cifra text-xs text-muted max-md:hidden">{c.punto_codigo}</span> : null}
                </span>
              </td>
              <td
                className={`${TD} text-muted max-md:order-4 max-md:text-[13px] max-md:before:mx-1.5 max-md:before:content-['·']`}
              >
                <span>
                  <span aria-hidden>{movimiento.flecha}</span> {movimiento.texto}
                </span>
              </td>
              <td className={`${TD} max-md:order-2 max-md:flex max-md:basis-28 max-md:justify-end`}>
                <Pildora tono={TONO_ESTADO[c.estado]}>{etiquetaEstado(c.estado)}</Pildora>
              </td>
              <td className={`${TD} max-md:order-6 max-md:basis-full`}>
                {c.responsable_nombre ? (
                  <span className="flex flex-col">
                    <span className="text-ink">{c.responsable_nombre}</span>
                    <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
                      {c.responsable_cedula ? <span>C.C. {c.responsable_cedula}</span> : null}
                      {c.estado === "confirmado" && c.firma_url ? (
                        <button type="button" className={ENLACE_GRIS} onClick={() => onVerFirma(c)}>
                          Ver firma
                        </button>
                      ) : null}
                    </span>
                  </span>
                ) : (
                  <span className="text-muted">—</span>
                )}
              </td>
              <td
                className={`${TD} whitespace-nowrap tabular-nums text-muted max-md:order-5 max-md:text-[13px] max-md:before:mx-1.5 max-md:before:content-['·']`}
              >
                {fechaCorta(c.resuelto_at ?? c.creado_at)}
              </td>
              <td className={`${TD} max-md:order-7 max-md:basis-full`}>
                <div className="flex items-center justify-end gap-1">
                  {principal ? (
                    <button type="button" className={BTN_FILA} onClick={principal.onClick}>
                      {principal.etiqueta}
                    </button>
                  ) : null}
                  <MenuAcciones etiqueta={`Más acciones para ${c.numero}`} items={menu} />
                </div>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
