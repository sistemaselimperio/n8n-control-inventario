"use client";

// Borradores (admin y encargada): traslados leidos del PDF que aun no se
// envian. Cada fila muestra lo leido en dos lineas (numero y archivo; origen →
// destino y fecha) y sus advertencias en una linea ambar; desde ahi se envia a
// los puntos (si el backend rechaza con 422 se muestran sus advertencias dentro
// de la fila), se edita o, desde el menu "⋯", se elimina.

import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { enviarTraslado, ErrorTraslado, fetchTraslados, type Traslado } from "@/lib/api";
import { CLAVE_TRASLADOS, nombrePunto, revalidarTraslados } from "@/lib/traslados";
import { claseBoton, ErrorConReintento, Panel, SkeletonLinea } from "@/components/ui";
import { BTN_PRINCIPAL } from "./compartido";
import { MenuAcciones } from "./MenuAcciones";

interface ErrorEnvio {
  mensaje: string;
  advertencias: string[];
}

// Borradores por enviar. Se comparte con la pagina (que muestra el conteo en
// el encabezado): misma clave SWR, una sola peticion.
export function useBorradores(refreshInterval: number, activo = true, empresaId?: string | null) {
  return useSWR(
    activo && empresaId ? [CLAVE_TRASLADOS, "borradores", empresaId] : null,
    () => fetchTraslados({ estado: "borrador", empresa_id: empresaId ?? undefined, limit: 100 }),
    { refreshInterval },
  );
}

export function SeccionBorradores({
  refreshInterval,
  empresaId,
  onEditar,
  onEliminar,
  onVerPdf,
}: {
  refreshInterval: number;
  empresaId: string;
  onEditar: (t: Traslado) => void;
  onEliminar: (t: Traslado) => void;
  onVerPdf: (t: Traslado) => void;
}) {
  const { data, error, isLoading, mutate } = useBorradores(refreshInterval, true, empresaId);
  const [enviando, setEnviando] = useState<string | null>(null);
  const [errores, setErrores] = useState<Record<string, ErrorEnvio>>({});
  const items = data?.items ?? [];

  const enviar = async (t: Traslado) => {
    setEnviando(t.id);
    setErrores((prev) => {
      const resto = { ...prev };
      delete resto[t.id];
      return resto;
    });
    try {
      await enviarTraslado(t.id);
      toast.success("Traslado enviado a los puntos");
      revalidarTraslados();
    } catch (err) {
      const e = err instanceof ErrorTraslado ? err : null;
      setErrores((prev) => ({
        ...prev,
        [t.id]: {
          mensaje: err instanceof Error ? err.message : "No se pudo enviar el traslado",
          advertencias: e?.advertencias ?? [],
        },
      }));
    } finally {
      setEnviando(null);
    }
  };

  return (
    <Panel conRelleno={false} titulo="Borradores" conteo={data ? String(data.total) : undefined}>
      {error ? (
        <div className="p-4">
          <ErrorConReintento mensaje={error.message} onReintentar={() => mutate()} />
        </div>
      ) : null}
      {isLoading && !data ? <SkeletonLinea className="m-4 h-12" /> : null}
      {data && items.length === 0 ? <p className="px-5 py-4 text-sm text-muted">No hay borradores por enviar.</p> : null}
      <ul aria-label="Borradores">
        {items.map((t) => {
          const fallo = errores[t.id];
          const origen = t.origen_punto ? nombrePunto(t.origen_punto) : (t.origen_texto ?? "—");
          const destino = t.destino_punto ? nombrePunto(t.destino_punto) : (t.destino_texto ?? "—");
          const numero = t.numero ?? "Sin número";
          return (
            <li key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-4 py-2.5 last:border-b-0 sm:px-5">
              <div className="min-w-0 flex-1 basis-56">
                <p className="flex min-w-0 items-baseline gap-2">
                  <span className={`cifra shrink-0 font-semibold ${t.numero ? "text-ink" : "text-muted"}`}>{numero}</span>
                  {t.pdf_url ? (
                    <button
                      type="button"
                      onClick={() => onVerPdf(t)}
                      className="min-w-0 cursor-pointer truncate text-left text-[13px] text-info underline-offset-2 hover:underline"
                      title="Ver PDF"
                    >
                      {t.archivo_nombre ?? "Ver PDF"}
                    </button>
                  ) : (
                    <span className="min-w-0 truncate text-[13px] text-muted">{t.archivo_nombre ?? "Sin archivo"}</span>
                  )}
                </p>
                <p className="truncate text-[13px] text-muted" title={t.concepto ?? undefined}>
                  {origen} → {destino} · {t.fecha ?? "sin fecha"}
                </p>
                {!t.empresa && t.nit_pdf ? (
                  <p className="text-xs text-muted">
                    NIT leído en el PDF: <span className="cifra">{t.nit_pdf}</span>
                  </p>
                ) : null}
                {t.advertencias.length > 0 ? (
                  <ul aria-label="Advertencias" className="mt-0.5 flex flex-col gap-0.5">
                    {t.advertencias.map((a) => (
                      <li key={a} className="flex items-start gap-1.5 text-xs text-warn">
                        <span aria-hidden className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-warn-fill" />
                        {a}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {fallo ? (
                  <div role="alert" className="mt-1 flex flex-col gap-0.5 text-xs text-danger-fg">
                    <p className="font-medium">{fallo.mensaje}</p>
                    {fallo.advertencias.length > 0 ? (
                      <ul className="list-disc pl-4">
                        {fallo.advertencias.map((a) => (
                          <li key={a}>{a}</li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                ) : null}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button type="button" className={BTN_PRINCIPAL} onClick={() => enviar(t)} disabled={enviando === t.id}>
                  {enviando === t.id ? "Enviando…" : "Enviar"}
                </button>
                <button type="button" className={claseBoton("fantasma", "md:min-h-9 md:px-3")} onClick={() => onEditar(t)}>
                  Editar
                </button>
                <MenuAcciones
                  etiqueta={`Más acciones para ${numero}`}
                  items={[{ etiqueta: "Eliminar", onSelect: () => onEliminar(t), peligro: true }]}
                />
              </div>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
