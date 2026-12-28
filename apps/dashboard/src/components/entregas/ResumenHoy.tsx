"use client";

// Tablero del dia de /entregas, en dos piezas:
//  - ResumenHoy: una tarjeta con la franja de cuatro cifras (entregadas hoy,
//    por revisar, sin terminar y remisiones) y debajo el grafico por hora.
//  - PorSedeHoy: facturas entregadas de las facturadas hoy, por sede, y las
//    devoluciones del dia.
// Las cifras con filtro son botones (aria-pressed) que cambian directamente los
// filtros de /entregas (estado / flujo, en la URL); la que coincide con el
// filtro activo queda marcada y, al pulsarla de nuevo, lo quita. Todo se
// calcula de lo ya cargado, sin pedirle nada nuevo al backend.

import { useMemo, type ReactNode } from "react";
import { TIPOS_REMISION, type Entrega, type LogEvent } from "@/lib/api";
import {
  esHoy,
  nombreSedeCorto,
  sumar,
  esSinBodega,
  tienePendiente,
  type FiltroEstado,
  type FiltroFlujo,
} from "@/lib/entregas";
import { SkeletonLinea } from "@/components/ui";
import { GraficoPorHora } from "@/components/entregas/GraficoPorHora";

const sedeDe = (e: Entrega) => nombreSedeCorto(e.sede_origen_nombre) ?? e.sede_origen_id;

// Cifras del dia a partir de lo cargado.
function calcularResumen(entregas: Entrega[] | undefined, logs: LogEvent[] | undefined) {
  // Las facturas sin productos de bodega no entran en los KPIs normales.
  const todas = (entregas ?? []).filter((e) => !esSinBodega(e));
  const hoy = todas.filter((e) => esHoy(e.capturado_at));
  // Facturadas = documentos capturados hoy; entregadas = de esos, los que ya
  // no tienen nada pendiente (procesados y con todo entregado).
  const entregadas = hoy.filter((e) => e.estado === "procesada" && !tienePendiente(e));
  const remisiones = hoy.filter((e) => TIPOS_REMISION.includes(e.tipo.toUpperCase()));
  const porRevisar = todas.filter((e) => e.estado === "pendiente_revision");
  const sinTerminar = todas.filter((e) => tienePendiente(e) && e.estado !== "pendiente_revision");
  const devoluciones = (logs ?? []).filter((l) => l.evento === "devolucion_registrada" && esHoy(l.timestamp));
  return {
    hoy,
    entregadas,
    remisiones,
    porRevisar,
    sinTerminar,
    devoluciones,
    unidadesPendientes: sinTerminar.reduce((total, e) => total + sumar(e.items, "cantidad_pendiente"), 0),
  };
}

// Una cifra de la franja: rotulo de 13px, valor de 28px y unidad pequeña. Con
// `alPulsar` es un boton; la elegida lleva un subrayado de 2px.
function Cifra({
  rotulo,
  valor,
  unidad,
  activa,
  alPulsar,
}: {
  rotulo: string;
  valor: number;
  unidad?: string;
  activa?: boolean;
  alPulsar?: () => void;
}) {
  const contenido: ReactNode = (
    <>
      <span className={`block text-[13px] ${activa ? "font-semibold text-ink" : "text-muted"}`}>{rotulo}</span>
      <span className="mt-0.5 flex items-baseline gap-1.5">
        <span className="text-[28px] font-normal leading-tight tabular-nums text-ink">{valor}</span>
        {unidad ? <span className="text-sm text-muted">{unidad}</span> : null}
      </span>
    </>
  );
  const clase = `-mb-px block min-h-11 w-full border-b-2 px-5 pb-3 pt-3.5 text-left ${
    activa ? "border-ink" : "border-transparent"
  }`;
  if (!alPulsar) return <div className={clase}>{contenido}</div>;
  return (
    <button
      type="button"
      onClick={alPulsar}
      aria-pressed={activa}
      className={`${clase} cursor-pointer transition-colors duration-150 hover:bg-surface-2/60 focus-visible:outline-offset-[-2px]`}
    >
      {contenido}
    </button>
  );
}

const CLASE_CELDA = "border-line max-lg:odd:border-r lg:border-r lg:last:border-r-0";

function FranjaCargando({ celdas }: { celdas: number }) {
  return (
    <div className={`grid grid-cols-2 border-b border-line ${celdas === 4 ? "lg:grid-cols-4" : "lg:grid-cols-3"}`} aria-hidden>
      {Array.from({ length: celdas }, (_, i) => (
        <div key={i} className={`${CLASE_CELDA} flex flex-col gap-2 px-5 py-4`}>
          <SkeletonLinea className="h-4 w-24" />
          <SkeletonLinea className="h-7 w-16" />
        </div>
      ))}
    </div>
  );
}

export function ResumenHoy({
  entregas,
  logs,
  puedeEditar,
  filtroEstado,
  filtroFlujo,
  onEstado,
  onFlujo,
}: {
  entregas: Entrega[] | undefined;
  logs: LogEvent[] | undefined;
  puedeEditar: boolean;
  filtroEstado: FiltroEstado;
  filtroFlujo: FiltroFlujo;
  onEstado: (valor: FiltroEstado) => void;
  onFlujo: (valor: FiltroFlujo) => void;
}) {
  const datos = useMemo(() => calcularResumen(entregas, logs), [entregas, logs]);
  const cargando = entregas === undefined;
  // Pulsar la cifra activa quita el filtro; cualquier otra lo aplica.
  const alternarEstado = (valor: Exclude<FiltroEstado, "todas">) => () =>
    onEstado(filtroEstado === valor ? "todas" : valor);
  // Rol de consulta: sin la cifra "Por revisar".
  const celdas = puedeEditar ? 4 : 3;

  return (
    <section aria-label="Hoy" className="overflow-hidden rounded-xl border border-line bg-surface">
      <h2 className="sr-only">Hoy</h2>
      {cargando ? (
        <FranjaCargando celdas={celdas} />
      ) : (
        <div className={`grid grid-cols-2 border-b border-line ${celdas === 4 ? "lg:grid-cols-4" : "lg:grid-cols-3"}`}>
          <div className={CLASE_CELDA}>
            <Cifra
              rotulo="Entregadas hoy"
              valor={datos.entregadas.length}
              unidad={`de ${datos.hoy.length} ${datos.hoy.length === 1 ? "factura" : "facturas"}`}
              activa={filtroEstado === "procesada"}
              alPulsar={alternarEstado("procesada")}
            />
          </div>
          {puedeEditar ? (
            <div className={CLASE_CELDA}>
              <Cifra
                rotulo="Por revisar"
                valor={datos.porRevisar.length}
                activa={filtroEstado === "revision"}
                alPulsar={alternarEstado("revision")}
              />
            </div>
          ) : null}
          <div className={CLASE_CELDA}>
            <Cifra
              rotulo="Sin terminar"
              valor={datos.sinTerminar.length}
              unidad={
                datos.sinTerminar.length > 0
                  ? `${datos.unidadesPendientes} ${datos.unidadesPendientes === 1 ? "unidad" : "unidades"}`
                  : undefined
              }
              activa={filtroEstado === "pendiente"}
              alPulsar={alternarEstado("pendiente")}
            />
          </div>
          <div className={CLASE_CELDA}>
            <Cifra
              rotulo="Remisiones hoy"
              valor={datos.remisiones.length}
              activa={filtroFlujo === "remisiones"}
              alPulsar={() => onFlujo(filtroFlujo === "remisiones" ? "todos" : "remisiones")}
            />
          </div>
        </div>
      )}
      {cargando ? <SkeletonLinea className="m-5 h-[170px]" /> : <GraficoPorHora entregas={entregas} />}
    </section>
  );
}

// Facturas entregadas por sede, de las facturadas hoy, con una barra de
// proporcion real, y las devoluciones del dia.
export function PorSedeHoy({
  entregas,
  logs,
}: {
  entregas: Entrega[] | undefined;
  logs: LogEvent[] | undefined;
}) {
  const datos = useMemo(() => calcularResumen(entregas, logs), [entregas, logs]);
  const filas = useMemo(() => {
    const mapa = new Map<string, { facturadas: number; entregadas: number }>();
    for (const e of datos.hoy) {
      const fila = mapa.get(sedeDe(e)) ?? { facturadas: 0, entregadas: 0 };
      fila.facturadas += 1;
      if (e.estado === "procesada" && !tienePendiente(e)) fila.entregadas += 1;
      mapa.set(sedeDe(e), fila);
    }
    return [...mapa.entries()].sort((a, b) => b[1].facturadas - a[1].facturadas);
  }, [datos.hoy]);

  return (
    <section aria-labelledby="por-sede-titulo" className="flex flex-col overflow-hidden rounded-xl border border-line bg-surface">
      <header className="flex items-center justify-between gap-3 border-b border-line px-5 py-3.5">
        <h2 id="por-sede-titulo" className="text-base font-semibold text-ink">
          Por sede, hoy
        </h2>
        <span className="text-[13px] text-muted">facturas entregadas</span>
      </header>
      {entregas === undefined ? (
        <div className="flex flex-col gap-3 px-5 py-3" aria-hidden>
          <SkeletonLinea className="h-9 w-full" />
          <SkeletonLinea className="h-9 w-full" />
        </div>
      ) : filas.length === 0 ? (
        <p className="px-5 py-3 text-[13px] text-muted">Todavía sin movimiento</p>
      ) : (
        <ul>
          {filas.map(([sede, f]) => {
            const proporcion = f.facturadas > 0 ? Math.min(100, (f.entregadas / f.facturadas) * 100) : 0;
            return (
              <li key={sede} className="border-b border-line px-5 py-2.5">
                <div className="flex justify-between gap-3 text-sm text-ink">
                  <span className="truncate">{sede}</span>
                  <span className="shrink-0 tabular-nums">
                    {f.entregadas} de {f.facturadas}
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-line">
                  <div className="h-full rounded-full bg-ok" style={{ width: `${proporcion}%` }} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <p className="px-5 py-3 text-[13px] text-muted">
        {logs === undefined ? "Devoluciones hoy: …" : `Devoluciones hoy: ${datos.devoluciones.length}`}
      </p>
    </section>
  );
}
