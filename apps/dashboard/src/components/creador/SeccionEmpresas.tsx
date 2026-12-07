"use client";

// Empresas de los traslados: el NIT del encabezado de cada PDF dice a cual
// pertenece, y en /traslados nunca se mezclan. Una empresa no se borra (hay
// traslados y comprobantes que la usan): solo se desactiva, y entonces deja de
// reconocerse por NIT al subir PDF y de ofrecerse al editar un borrador. El NIT
// es unico entre empresas (el backend responde 409 si se repite).

import { useState } from "react";
import useSWR from "swr";
import { actualizarEmpresa, crearEmpresa, fetchEmpresasAdmin, type EmpresaAdmin } from "@/lib/api";
import { ErrorConReintento, Panel } from "@/components/ui";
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

const limpiarNombre = (v: string) => v.trim().replace(/\s+/g, " ");
// Sin espacios ni puntos: "74.439.231 - 1" -> "74439231-1".
const limpiarNit = (v: string) => v.replace(/[\s.]/g, "");
// Digitos del NIT (5 a 12), guion y un digito de verificacion (misma regla del backend).
const NIT_VALIDO = /^\d{5,12}-\d$/;

function FilaEmpresa({ e, onCambio }: { e: EmpresaAdmin; onCambio: () => void }) {
  const [editando, setEditando] = useState(false);
  const [nombre, setNombre] = useState(e.nombre);
  const [nit, setNit] = useState(e.nit);

  const valido = limpiarNombre(nombre) !== "" && NIT_VALIDO.test(limpiarNit(nit));

  const guardar = async () => {
    const cambios: { nombre?: string; nit?: string } = {};
    if (limpiarNombre(nombre) !== e.nombre) cambios.nombre = limpiarNombre(nombre);
    if (limpiarNit(nit) !== e.nit) cambios.nit = limpiarNit(nit);
    if (await ejecutar(() => actualizarEmpresa(e.id, cambios), "Empresa actualizada")) {
      setEditando(false);
      onCambio();
    }
  };

  if (editando) {
    return (
      <li className={FILA}>
        <input aria-label="Nombre de la empresa" value={nombre} onChange={(ev) => setNombre(ev.target.value)} maxLength={120} className={`${INPUT} min-w-[200px] flex-1`} />
        <input aria-label="NIT de la empresa" value={nit} onChange={(ev) => setNit(ev.target.value)} className={`${INPUT} w-44`} />
        <button className={BOTON_LINK} onClick={guardar} disabled={!valido}>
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
      <span className="min-w-[200px] flex-1 font-medium text-ink">{e.nombre}</span>
      <span className="cifra text-muted">{`NIT ${e.nit}`}</span>
      <Insignia activo={e.activo} />
      <button
        className={BOTON_LINK}
        onClick={() => {
          setNombre(e.nombre);
          setNit(e.nit);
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
              () => actualizarEmpresa(e.id, { activo: !e.activo }),
              e.activo ? "Empresa desactivada" : "Empresa activada"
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

export function SeccionEmpresas() {
  const { data, error, isLoading, mutate } = useSWR(["creador-empresas"], () => fetchEmpresasAdmin());
  const [nombre, setNombre] = useState("");
  const [nit, setNit] = useState("");
  const [enviando, setEnviando] = useState(false);

  const valido = limpiarNombre(nombre) !== "" && NIT_VALIDO.test(limpiarNit(nit));

  const agregar = async () => {
    setEnviando(true);
    const ok = await ejecutar(
      () => crearEmpresa({ nombre: limpiarNombre(nombre), nit: limpiarNit(nit) }),
      "Empresa agregada"
    );
    setEnviando(false);
    if (ok) {
      setNombre("");
      setNit("");
      mutate();
    }
  };

  return (
    <Panel
      conRelleno={false}
      titulo="Empresas de los traslados"
      subtitulo="Cada PDF de traslado se asigna a la empresa cuyo NIT trae en el encabezado. Una empresa no se borra: se desactiva."
      conteo={data ? String(data.length) : undefined}
    >
      <div role="group" aria-label="Agregar empresa" className="flex flex-wrap items-end gap-3 border-b border-line p-4 sm:p-5">
        <Campo etiqueta="Nombre" className="min-w-[200px] flex-1">
          <input value={nombre} onChange={(e) => setNombre(e.target.value)} maxLength={120} className={INPUT} />
        </Campo>
        <Campo etiqueta="NIT" className="w-48">
          <input value={nit} onChange={(e) => setNit(e.target.value)} placeholder="900123456-7" className={INPUT} />
        </Campo>
        <button onClick={agregar} disabled={enviando || !valido} className={BOTON_PRIMARIO}>
          Agregar empresa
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
            <FilaEmpresa key={e.id} e={e} onCambio={() => mutate()} />
          ))}
        </Lista>
      )}
    </Panel>
  );
}
