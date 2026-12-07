"use client";

// Devueltos (admin y encargada): comprobantes que un punto rechazo, con el
// motivo, para corregirlos y reenviarlos. Historial y la eliminacion del
// traslado van en el menu "⋯" de cada fila.

import useSWR from "swr";
import { fetchComprobantes, type Comprobante } from "@/lib/api";
import { CLAVE_TRASLADOS, type PerfilTraslados } from "@/lib/traslados";
import { ErrorConReintento, Panel, SkeletonLinea } from "@/components/ui";
import { armarAcciones, BTN_SECUNDARIO, type ManejadoresComprobante } from "./compartido";
import { MenuAcciones } from "./MenuAcciones";

// Devueltos por corregir. Se comparte con la pagina (conteo del encabezado):
// misma clave SWR, una sola peticion.
export function useDevueltos(refreshInterval: number, activo = true, empresaId?: string | null) {
  return useSWR(
    activo && empresaId ? [CLAVE_TRASLADOS, "devueltos", empresaId] : null,
    () => fetchComprobantes({ estado: "devuelto", empresa_id: empresaId ?? undefined, limit: 100 }),
    { refreshInterval },
  );
}

export function SeccionDevueltos({
  perfil,
  refreshInterval,
  empresaId,
  ...manejadores
}: { perfil: PerfilTraslados; refreshInterval: number; empresaId: string } & ManejadoresComprobante) {
  const { data, error, isLoading, mutate } = useDevueltos(refreshInterval, true, empresaId);
  const items: Comprobante[] = data?.items ?? [];

  return (
    <Panel conRelleno={false} titulo="Devueltos" conteo={data ? String(data.total) : undefined}>
      {error ? (
        <div className="p-4">
          <ErrorConReintento mensaje={error.message} onReintentar={() => mutate()} />
        </div>
      ) : null}
      {isLoading && !data ? <SkeletonLinea className="m-4 h-12" /> : null}
      {data && items.length === 0 ? <p className="px-5 py-4 text-sm text-muted">No hay devueltos.</p> : null}
      <ul aria-label="Devueltos">
        {items.map((c) => {
          const { principal, menu } = armarAcciones(perfil, c, manejadores, {
            etiquetaReenviar: "Corregir y reenviar",
            etiquetaEliminar: "Eliminar traslado",
            incluirDevolver: false,
          });
          return (
            <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-4 py-2.5 last:border-b-0 sm:px-5">
              <div className="min-w-0 flex-1 basis-56">
                <p className="flex min-w-0 items-baseline gap-2">
                  <span className="cifra shrink-0 font-semibold text-ink">{c.numero}</span>
                  <span className="min-w-0 truncate text-[13px] text-muted">{c.punto_nombre ?? "—"}</span>
                </p>
                <p className="truncate text-[13px] text-danger-fg" title={c.motivo_devolucion ?? undefined}>
                  {c.motivo_devolucion ?? "—"}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {principal ? (
                  <button type="button" className={BTN_SECUNDARIO} onClick={principal.onClick}>
                    {principal.etiqueta}
                  </button>
                ) : null}
                <MenuAcciones etiqueta={`Más acciones para ${c.numero}`} items={menu} />
              </div>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
