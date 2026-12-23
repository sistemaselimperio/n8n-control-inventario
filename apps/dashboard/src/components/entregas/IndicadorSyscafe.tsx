"use client";

// Indicador de la ultima revision de SysCafé hecha por el agente local
// (GET /syscafe/estado). Avisa si el agente lleva rato sin reportar.

import { useEffect, useState } from "react";
import useSWR from "swr";
import { fetchSyscafeEstado } from "@/lib/api";

// Si el dashboard pasa a Vercel, poner el intervalo en 0 para dejar solo el
// boton "Actualizar" y no gastar invocaciones con el sondeo.
const INTERVALO_CONSULTA_MS = 60_000;
const UMBRAL_ATRASO_MIN = 5;
// Cada cuanto se recalcula el texto relativo sin nuevas peticiones.
const INTERVALO_REFRESCO_TEXTO_MS = 30_000;

export type EstadoSyscafe = "ok" | "atrasado" | "sin_reporte";

function haceTexto(minutos: number): string {
  if (minutos < 1) return "hace menos de 1 min";
  if (minutos < 60) return `hace ${Math.floor(minutos)} min`;
  const horas = minutos / 60;
  if (horas < 24) return `hace ${Math.floor(horas)} h`;
  const dias = Math.floor(horas / 24);
  return `hace ${dias} ${dias === 1 ? "día" : "días"}`;
}

// Funcion pura: dado el ISO de la ultima revision y la hora actual, devuelve
// el estado y el texto a mostrar.
export function evaluarRevisionSyscafe(
  ultimaRevision: string | null,
  ahora: Date,
): { estado: EstadoSyscafe; texto: string } {
  if (!ultimaRevision) {
    return { estado: "sin_reporte", texto: "SysCafé aún no ha reportado — revise el PC del agente" };
  }
  const minutos = Math.max(0, (ahora.getTime() - new Date(ultimaRevision).getTime()) / 60_000);
  if (minutos > UMBRAL_ATRASO_MIN) {
    return {
      estado: "atrasado",
      texto: `SysCafé sin revisar ${haceTexto(minutos)} — revise el PC del agente`,
    };
  }
  return { estado: "ok", texto: `SysCafé revisado ${haceTexto(minutos)}` };
}

export function IndicadorSyscafe() {
  const { data, error, mutate, isValidating } = useSWR("syscafe-estado", fetchSyscafeEstado, {
    refreshInterval: INTERVALO_CONSULTA_MS,
    refreshWhenHidden: false,
    revalidateOnFocus: true,
  });

  const [ahora, setAhora] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setAhora(new Date()), INTERVALO_REFRESCO_TEXTO_MS);
    return () => clearInterval(id);
  }, []);

  if (!data && !error) return null;

  const falla = !data;
  const evaluado = data ? evaluarRevisionSyscafe(data.ultima_revision, ahora) : null;
  const alerta = evaluado !== null && evaluado.estado !== "ok";

  return (
    <span className="flex items-center gap-2 text-xs">
      <span
        className={`flex items-center gap-1.5 font-medium ${
          falla ? "text-subtle" : alerta ? "text-danger-fg" : "text-ok-fg"
        }`}
      >
        <span
          className={`h-1.5 w-1.5 rounded-full ${falla ? "bg-subtle" : alerta ? "bg-danger-fg" : "bg-ok-fg"}`}
        />
        {falla ? "No se pudo consultar SysCafé" : evaluado?.texto}
      </span>
      <button
        type="button"
        onClick={() => mutate()}
        disabled={isValidating}
        className="cursor-pointer rounded-md border border-line px-2 py-0.5 text-xs text-muted transition-colors hover:bg-surface-2 hover:text-ink disabled:cursor-wait disabled:opacity-50"
      >
        Actualizar
      </button>
    </span>
  );
}
