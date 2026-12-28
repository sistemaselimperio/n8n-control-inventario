"use client";

// Excepciones de producto de bodega: referencias de SysCafé que cuentan como
// producto de bodega aunque su unidad no sea de las de bodega. El agente local
// lee las activas (GET /syscafe/excepciones). No se borran: solo se desactivan.

import { useState } from "react";
import useSWR from "swr";
import {
  actualizarExcepcionBodega,
  crearExcepcionBodega,
  fetchExcepcionesBodegaAdmin,
  type ExcepcionBodegaAdmin,
} from "@/lib/api";
import { ErrorConReintento, Panel } from "@/components/ui";
import { formatearFechaHora } from "@/lib/entregas";
import {
  INPUT,
  BOTON_PRIMARIO,
  BOTON_LINK,
  BOTON_CANCELAR,
  Campo,
  Insignia,
  ejecutar,
  Cargando,
  Lista,
  FILA,
} from "./compartido";

function FilaExcepcion({ e, onCambio }: { e: ExcepcionBodegaAdmin; onCambio: () => void }) {
  const [editando, setEditando] = useState(false);
  const [descripcion, setDescripcion] = useState(e.descripcion);

  if (editando) {
    return (
      <li className={FILA}>
        <span className="cifra w-40 shrink-0 text-[16px] text-ink">{e.referencia}</span>
        <input
          aria-label="Descripción de la referencia"
          value={descripcion}
          onChange={(ev) => setDescripcion(ev.target.value)}
          className={`${INPUT} min-w-[160px] flex-1`}
        />
        <button
          className={BOTON_LINK}
          onClick={async () => {
            if (
              await ejecutar(
                () => actualizarExcepcionBodega(e.referencia, { descripcion: descripcion.trim() }),
                "Excepción actualizada"
              )
            ) {
              setEditando(false);
              onCambio();
            }
          }}
        >
          Guardar
        </button>
        <button className={BOTON_CANCELAR} onClick={() => setEditando(false)}>
          Cancelar
        </button>
      </li>
    );
  }

  return (
    <li className={FILA}>
      <span className="cifra w-40 shrink-0 text-[16px] text-ink">{e.referencia}</span>
      <span className="min-w-[160px] flex-1 text-muted">{e.descripcion || "—"}</span>
      <span className="w-36 shrink-0 text-[13px] text-soft">
        {e.origen === "app" ? "Aprendida en la app" : "Creador"}
      </span>
      <span className="w-28 shrink-0 truncate text-[13px] text-muted">{e.creado_por || "—"}</span>
      <span className="w-40 shrink-0 text-[13px] tabular-nums text-muted">{formatearFechaHora(e.creado_at)}</span>
      <Insignia activo={e.activo} />
      <button
        className={BOTON_LINK}
        onClick={() => {
          setDescripcion(e.descripcion);
          setEditando(true);
        }}
      >
        Editar
      </button>
      <button
        className={BOTON_LINK}
        onClick={async () => {
          if (
            await ejecutar(
              () => actualizarExcepcionBodega(e.referencia, { activo: !e.activo }),
              e.activo ? "Excepción desactivada" : "Excepción activada"
            )
          )
            onCambio();
        }}
      >
        {e.activo ? "Desactivar" : "Activar"}
      </button>
    </li>
  );
}

export function SeccionExcepcionesBodega() {
  const { data, error, isLoading, mutate } = useSWR(["creador-excepciones-bodega"], () =>
    fetchExcepcionesBodegaAdmin()
  );
  const [referencia, setReferencia] = useState("");
  const [descripcion, setDescripcion] = useState("");
  const [enviando, setEnviando] = useState(false);

  const agregar = async () => {
    setEnviando(true);
    const ok = await ejecutar(
      () => crearExcepcionBodega({ referencia: referencia.trim().toUpperCase(), descripcion: descripcion.trim() }),
      "Excepción agregada"
    );
    setEnviando(false);
    if (ok) {
      setReferencia("");
      setDescripcion("");
      mutate();
    }
  };

  return (
    <Panel
      conRelleno={false}
      titulo="Productos de bodega (excepciones)"
      subtitulo="Referencias de SysCafé que cuentan como producto de bodega aunque su unidad no sea BULTO, KILO, LIBRA, CUARTO, ROLLO o @RROBA. El agente las toma en el siguiente minuto. Las marcadas como Aprendida en la app las agregó el sistema cuando un bodeguero registró una cantidad de ese producto; al desactivar una, los productos que aún no tienen entregas vuelven a ser otros productos."
      conteo={data ? String(data.length) : undefined}
    >
      <div className="flex flex-wrap items-end gap-3 border-b border-line p-4 sm:p-5">
        <Campo etiqueta="Referencia" className="w-44">
          <input value={referencia} onChange={(e) => setReferencia(e.target.value)} className={`${INPUT} uppercase`} />
        </Campo>
        <Campo etiqueta="Descripción (opcional)" className="min-w-[200px] flex-1">
          <input value={descripcion} onChange={(e) => setDescripcion(e.target.value)} className={INPUT} />
        </Campo>
        <button onClick={agregar} disabled={enviando || !referencia.trim()} className={BOTON_PRIMARIO}>
          Agregar
        </button>
      </div>

      {error ? (
        <div className="p-4 sm:p-5">
          <ErrorConReintento mensaje={error.message} onReintentar={() => mutate()} />
        </div>
      ) : null}
      {isLoading || !data ? (
        error ? null : <Cargando />
      ) : (
        <Lista vacio={data.length === 0}>
          {data.map((e) => (
            <FilaExcepcion key={e.referencia} e={e} onCambio={() => mutate()} />
          ))}
        </Lista>
      )}
    </Panel>
  );
}
