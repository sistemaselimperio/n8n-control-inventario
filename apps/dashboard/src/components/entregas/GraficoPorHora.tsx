"use client";

// Grafico "Entregas por hora, hoy": barras cuadradas dibujadas a mano en SVG
// (sin libreria de graficos). Cuenta las entregas por hora de captura de lo que
// la pagina ya cargo. Si esa misma carga cubre completo el dia de ayer, lo
// dibuja en gris palido al lado de cada hora.

import { useEffect, useRef, useState, type RefObject } from "react";
import type { Entrega } from "@/lib/api";

const HORA_INICIO = 7;
const HORA_FIN = 18;
// Tope del listado que carga la pagina (GET /entregas?limit=150): si llega
// justo al tope, el dia mas antiguo puede estar incompleto.
const LIMITE_CARGA = 150;

const mismoDia = (a: Date, b: Date) => a.toDateString() === b.toDateString();

export type ConteoPorHora = {
  hoy: Record<number, number>;
  ayer: Record<number, number>;
  totalHoy: number;
  // true solo si ayer tiene entregas y la carga lo cubre completo.
  mostrarAyer: boolean;
};

// Cuenta entregas por hora local de captura, de hoy y de ayer.
export function contarPorHora(entregas: Entrega[], ahora: Date = new Date()): ConteoPorHora {
  const ayerFecha = new Date(ahora);
  ayerFecha.setDate(ayerFecha.getDate() - 1);
  const inicioAyer = new Date(ayerFecha.getFullYear(), ayerFecha.getMonth(), ayerFecha.getDate()).getTime();

  const hoy: Record<number, number> = {};
  const ayer: Record<number, number> = {};
  let totalHoy = 0;
  let totalAyer = 0;
  let masAntigua = Infinity;
  for (const e of entregas) {
    if (!e.capturado_at) continue;
    const fecha = new Date(e.capturado_at);
    masAntigua = Math.min(masAntigua, fecha.getTime());
    const hora = fecha.getHours();
    if (mismoDia(fecha, ahora)) {
      hoy[hora] = (hoy[hora] ?? 0) + 1;
      totalHoy += 1;
    } else if (mismoDia(fecha, ayerFecha)) {
      ayer[hora] = (ayer[hora] ?? 0) + 1;
      totalAyer += 1;
    }
  }
  const ayerCubierto = entregas.length < LIMITE_CARGA || masAntigua < inicioAyer;
  return { hoy, ayer, totalHoy, mostrarAyer: totalAyer > 0 && ayerCubierto };
}

// Ancho disponible del contenedor, para dibujar el SVG a su tamano real y que
// el texto de los ejes no se escale.
function useAncho(): [RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [ancho, setAncho] = useState(720);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const obs = new ResizeObserver(([entrada]) => {
      const w = Math.floor(entrada.contentRect.width);
      if (w > 0) setAncho(w);
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, []);
  return [ref, ancho];
}

const ALTO = 170;
const MARGEN_IZQ = 30;
const Y_TOPE = 20;
const Y_BASE = 150;

export function GraficoPorHora({ entregas }: { entregas: Entrega[] }) {
  const [ref, ancho] = useAncho();
  const { hoy, ayer, totalHoy, mostrarAyer } = contarPorHora(entregas);

  const conDatos = Object.keys(hoy).map(Number);
  const inicio = Math.min(HORA_INICIO, ...conDatos);
  const fin = Math.max(HORA_FIN, ...conDatos);
  const horas = Array.from({ length: fin - inicio + 1 }, (_, i) => inicio + i);

  const maximo = Math.max(
    1,
    ...horas.map((h) => hoy[h] ?? 0),
    ...(mostrarAyer ? horas.map((h) => ayer[h] ?? 0) : []),
  );
  // Tres lineas guia con valores enteros: tope multiplo de 3 (minimo 3).
  const tope = Math.max(3, Math.ceil(maximo / 3) * 3);
  const ticks = [0, tope / 3, (tope / 3) * 2, tope];
  const y = (valor: number) => Y_BASE - (valor / tope) * (Y_BASE - Y_TOPE);

  const ranura = (ancho - MARGEN_IZQ) / horas.length;
  const anchoBarra = Math.min(22, ranura * (mostrarAyer ? 0.32 : 0.45));
  const centro = (i: number) => MARGEN_IZQ + ranura * (i + 0.5);

  return (
    <div className="px-5 pb-3 pt-4">
      <div className="mb-2 flex items-center justify-between text-xs text-muted">
        <span>Entregas por hora, hoy</span>
        {totalHoy > 0 && mostrarAyer ? <span>Ayer en gris</span> : null}
      </div>
      <div ref={ref} className="w-full">
        <svg
          width={ancho}
          height={ALTO}
          viewBox={`0 0 ${ancho} ${ALTO}`}
          role="img"
          aria-label={
            totalHoy > 0
              ? `Entregas por hora, hoy: ${totalHoy} en total`
              : "Entregas por hora, hoy: sin entregas registradas"
          }
          className="block max-w-full"
        >
          {totalHoy === 0 ? (
            <>
              <line x1={MARGEN_IZQ} x2={ancho} y1={Y_BASE} y2={Y_BASE} stroke="#cdd3cb" strokeWidth={1.5} />
              <text x={ancho / 2} y={90} fontSize={13} fill="var(--color-muted)" textAnchor="middle">
                Sin entregas registradas hoy
              </text>
            </>
          ) : (
            <>
              <g stroke="var(--color-line)">
                {ticks.slice(1).map((t) => (
                  <line key={t} x1={MARGEN_IZQ} x2={ancho} y1={y(t)} y2={y(t)} />
                ))}
              </g>
              <line x1={MARGEN_IZQ} x2={ancho} y1={Y_BASE} y2={Y_BASE} stroke="#cdd3cb" strokeWidth={1.5} />
              <g fontSize={12} fill="var(--color-muted)">
                {ticks.map((t) => (
                  <text key={t} x={0} y={y(t) + 4}>
                    {t}
                  </text>
                ))}
              </g>
              <g fontSize={12} fill="var(--color-muted)" textAnchor="middle">
                {horas.map((h, i) =>
                  (h - inicio) % 2 === 0 ? (
                    <text key={h} x={centro(i)} y={ALTO - 2}>
                      {h}:00
                    </text>
                  ) : null,
                )}
              </g>
              {mostrarAyer ? (
                <g fill="#d9dfd6">
                  {horas.map((h, i) =>
                    ayer[h] ? (
                      <rect
                        key={h}
                        x={centro(i) - anchoBarra - 1}
                        y={y(ayer[h])}
                        width={anchoBarra}
                        height={Y_BASE - y(ayer[h])}
                      />
                    ) : null,
                  )}
                </g>
              ) : null}
              <g fill="var(--color-ok)">
                {horas.map((h, i) =>
                  hoy[h] ? (
                    <rect
                      key={h}
                      x={mostrarAyer ? centro(i) + 1 : centro(i) - anchoBarra / 2}
                      y={y(hoy[h])}
                      width={anchoBarra}
                      height={Y_BASE - y(hoy[h])}
                    />
                  ) : null,
                )}
              </g>
            </>
          )}
        </svg>
      </div>
    </div>
  );
}
