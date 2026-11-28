"use client";

// Traslados entre puntos. La encargada (y el admin) suben los PDF, revisan los
// borradores y los envian a los puntos; cada punto confirma la recepcion con
// firma o devuelve el comprobante con un motivo. Una lista unica de
// comprobantes con filtro por estado (tarjetas con conteo), busqueda y filtros
// en una barra compacta, en tabla (escritorio) o tarjetas (celular); arriba, lo
// que necesita atencion (borradores y devueltos). Los
// permisos por perfil viven en lib/traslados.ts; el backend los vuelve a
// verificar. Los datos se revalidan por Supabase Realtime y, de respaldo, por
// el polling de SWR.

import { useEffect, useMemo, useRef, useState } from "react";
import useSWR from "swr";
import {
  fetchComprobantes,
  fetchTrasladoPuntos,
  type Comprobante,
  type EstadoComprobante,
  type Traslado,
  type TipoComprobante,
} from "@/lib/api";
import { useSesion } from "@/lib/SesionProvider";
import { CLAVE_TRASLADOS, perfilTraslados, revalidarTraslados } from "@/lib/traslados";
import { useTrasladosEnVivo } from "@/lib/useTrasladosEnVivo";
import { BuscadorBarra, PestanasConteo } from "@/components/filtros";
import { IndicadorEnVivo } from "@/components/entregas/IndicadorEnVivo";
import {
  CLASE_CAMPO,
  claseBoton,
  EncabezadoPagina,
  ErrorConReintento,
  EstadoVacio,
  Panel,
  Segmentado,
  SkeletonLinea,
} from "@/components/ui";
import { etiquetaPuntoOpcion } from "@/lib/traslados";
import { ResumenAtencion } from "@/components/traslados/ResumenAtencion";
import { SeccionBorradores, useBorradores } from "@/components/traslados/SeccionBorradores";
import { SeccionDevueltos, useDevueltos } from "@/components/traslados/SeccionDevueltos";
import { SubidaPdfs } from "@/components/traslados/SubidaPdfs";
import { TablaComprobantes } from "@/components/traslados/TablaComprobantes";
import { ModalConfirmarComprobante } from "@/components/traslados/ModalConfirmarComprobante";
import { ModalDevolver } from "@/components/traslados/ModalDevolver";
import { ModalEditarBorrador } from "@/components/traslados/ModalEditarBorrador";
import { ModalEliminarTraslado } from "@/components/traslados/ModalEliminarTraslado";
import { ModalHistorial } from "@/components/traslados/ModalHistorial";
import { ModalReenviar } from "@/components/traslados/ModalReenviar";
import { ModalVisor } from "@/components/traslados/ModalVisor";

const TANDA = 50;

type Modal =
  | { tipo: "visor"; titulo: string; url: string; formato: "pdf" | "imagen" }
  | { tipo: "historial"; id: string; titulo: string }
  | { tipo: "confirmar"; comprobante: Comprobante }
  | { tipo: "devolver"; comprobante: Comprobante }
  | { tipo: "reenviar"; comprobante: Comprobante }
  | { tipo: "editar"; traslado: Traslado }
  | { tipo: "eliminar"; trasladoId: string; numero: string };

function useDebounce<T>(valor: T, ms: number): T {
  const [v, setV] = useState(valor);
  useEffect(() => {
    const t = setTimeout(() => setV(valor), ms);
    return () => clearTimeout(t);
  }, [valor, ms]);
  return v;
}

const ESTADOS: { valor: EstadoComprobante | "todos"; texto: string }[] = [
  { valor: "todos", texto: "Todos" },
  { valor: "pendiente", texto: "Pendientes" },
  { valor: "confirmado", texto: "Confirmados" },
  { valor: "devuelto", texto: "Devueltos" },
];

export default function TrasladosPage() {
  const { usuario } = useSesion();
  const perfil = useMemo(() => perfilTraslados(usuario), [usuario]);
  const { enVivo, refreshInterval } = useTrasladosEnVivo();

  const [busqueda, setBusqueda] = useState("");
  const q = useDebounce(busqueda.trim(), 300);
  const [puntoId, setPuntoId] = useState("");
  const [estado, setEstado] = useState<EstadoComprobante | "">("");
  const [tipo, setTipo] = useState<TipoComprobante | "">("");
  const [limite, setLimite] = useState(TANDA);
  const [modal, setModal] = useState<Modal | null>(null);
  // Entrada de archivos de SubidaPdfs: el boton "Subir PDF" del encabezado la abre.
  const entradaPdfRef = useRef<HTMLInputElement>(null);

  const verFiltroPunto = perfil.acceso && !perfil.puntoId;
  const { data: puntos } = useSWR(
    perfil.acceso && (perfil.gestiona || verFiltroPunto) ? [CLAVE_TRASLADOS, "puntos"] : null,
    () => fetchTrasladoPuntos(),
  );

  const filtros = {
    punto_id: puntoId || undefined,
    estado: estado || undefined,
    tipo: tipo || undefined,
    q: q || undefined,
    limit: limite,
  };
  const { data, error, isLoading, mutate } = useSWR(
    perfil.acceso ? [CLAVE_TRASLADOS, "comprobantes", filtros] : null,
    () => fetchComprobantes(filtros),
    { refreshInterval, keepPreviousData: true },
  );
  // Pendientes de confirmar (sin filtros): cifra del encabezado.
  const { data: pendientes } = useSWR(
    perfil.acceso ? [CLAVE_TRASLADOS, "pendientes"] : null,
    () => fetchComprobantes({ estado: "pendiente", limit: 1 }),
    { refreshInterval },
  );
  const { data: borradores } = useBorradores(refreshInterval, perfil.acceso && perfil.gestiona);
  const { data: devueltos } = useDevueltos(refreshInterval, perfil.acceso && perfil.gestiona);
  // Conteo de cada estado con el resto de filtros aplicados: peticiones de un
  // solo elemento (limit: 1), solo para leer el total. Cuelgan de CLAVE_TRASLADOS,
  // asi revalidarTraslados() las refresca junto con la lista.
  const filtrosSinEstado = { punto_id: puntoId || undefined, tipo: tipo || undefined, q: q || undefined };
  const { data: conteos } = useSWR(
    perfil.acceso ? [CLAVE_TRASLADOS, "conteos", filtrosSinEstado] : null,
    async () => {
      const totales = await Promise.all(
        ESTADOS.map((e) =>
          fetchComprobantes({ ...filtrosSinEstado, estado: e.valor === "todos" ? undefined : e.valor, limit: 1 }),
        ),
      );
      return Object.fromEntries(ESTADOS.map((e, i) => [e.valor, totales[i].total])) as Record<
        EstadoComprobante | "todos",
        number
      >;
    },
    { refreshInterval, keepPreviousData: true },
  );

  if (!perfil.acceso) {
    return (
      <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-5 px-4 py-6 sm:px-6 sm:py-8">
        <EncabezadoPagina titulo="Traslados" />
        <EstadoVacio titulo="Tu cuenta no tiene acceso a los traslados." ayuda="Si lo necesitas, solicita el acceso al administrador." />
      </main>
    );
  }

  const items = data?.items ?? [];
  const hayFiltros = Boolean(puntoId || estado || tipo || busqueda);
  const cerrar = () => setModal(null);
  const hecho = () => {
    setModal(null);
    revalidarTraslados();
  };

  const manejadores = {
    onHistorial: (c: Comprobante) => setModal({ tipo: "historial", id: c.id, titulo: c.numero }),
    onConfirmar: (c: Comprobante) => setModal({ tipo: "confirmar", comprobante: c }),
    onDevolver: (c: Comprobante) => setModal({ tipo: "devolver", comprobante: c }),
    onReenviar: (c: Comprobante) => setModal({ tipo: "reenviar", comprobante: c }),
    onEliminar: (c: Comprobante) => setModal({ tipo: "eliminar", trasladoId: c.traslado_id, numero: c.numero }),
  };
  const verPdf = (titulo: string, url: string | null | undefined) =>
    url && setModal({ tipo: "visor", titulo, url, formato: "pdf" });

  return (
    <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-4 px-4 py-6 sm:px-6">
      <EncabezadoPagina
        titulo="Traslados"
        descripcion={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>
              <ResumenAtencion
                perfil={perfil}
                borradores={borradores?.total}
                devueltos={devueltos?.total}
                pendientes={pendientes?.total}
              />
            </span>
            <IndicadorEnVivo enVivo={enVivo} />
          </span>
        }
        acciones={
          perfil.gestiona ? (
            <button type="button" onClick={() => entradaPdfRef.current?.click()} className={claseBoton("primario")}>
              Subir PDF
            </button>
          ) : null
        }
      />

      {perfil.gestiona ? (
        <>
          <SubidaPdfs entradaRef={entradaPdfRef} />
          {/* Lo que necesita atencion: dos tarjetas lado a lado (en columna en el
              celular) que comparten el borde inferior. */}
          <div className="grid gap-4 lg:grid-cols-2">
            <SeccionBorradores
              refreshInterval={refreshInterval}
              onEditar={(t) => setModal({ tipo: "editar", traslado: t })}
              onEliminar={(t) => setModal({ tipo: "eliminar", trasladoId: t.id, numero: t.numero ?? t.archivo_nombre ?? "sin número" })}
              onVerPdf={(t) => verPdf(t.archivo_nombre ?? "Traslado", t.pdf_url)}
            />
            <SeccionDevueltos perfil={perfil} refreshInterval={refreshInterval} {...manejadores} />
          </div>
        </>
      ) : null}

      <Panel conRelleno={false} titulo="Comprobantes" conteo={data ? String(data.total) : undefined}>
        <PestanasConteo
          etiqueta="Estado"
          valor={estado || "todos"}
          onCambio={(v) => {
            setEstado(v === "todos" ? "" : v);
            setLimite(TANDA);
          }}
          sinConteo={!conteos}
          opciones={ESTADOS.map((e) => ({ valor: e.valor, texto: e.texto, conteo: conteos?.[e.valor] }))}
        />
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 pb-3.5 sm:px-5">
          <BuscadorBarra
            id="traslados-buscar"
            etiqueta="Buscar por número o archivo"
            valor={busqueda}
            onCambio={(v) => {
              setBusqueda(v);
              setLimite(TANDA);
            }}
            placeholder="Buscar por número o archivo"
            claseCampo={CLASE_CAMPO}
          />
          {verFiltroPunto ? (
            <select
              aria-label="Punto"
              value={puntoId}
              onChange={(e) => {
                setPuntoId(e.target.value);
                setLimite(TANDA);
              }}
              className={CLASE_CAMPO}
            >
              <option value="">Todos los puntos</option>
              {(puntos ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {etiquetaPuntoOpcion(p)}
                </option>
              ))}
            </select>
          ) : null}
          <Segmentado
            etiqueta="Movimiento"
            valor={tipo || "todos"}
            onCambiar={(v) => {
              setTipo(v === "todos" ? "" : v);
              setLimite(TANDA);
            }}
            opciones={[
              { valor: "todos" as const, etiqueta: "Todos" },
              { valor: "salida" as const, etiqueta: "Salida" },
              { valor: "ingreso" as const, etiqueta: "Ingreso" },
            ]}
          />
          {hayFiltros ? (
            <button
              type="button"
              onClick={() => {
                setBusqueda("");
                setPuntoId("");
                setEstado("");
                setTipo("");
                setLimite(TANDA);
              }}
              className={claseBoton("fantasma")}
            >
              Limpiar filtros
            </button>
          ) : null}
        </div>

        {error ? (
          <div className="p-4 sm:p-5">
            <ErrorConReintento mensaje={error.message} onReintentar={() => mutate()} />
          </div>
        ) : null}
        {isLoading && !data ? (
          <div className="flex flex-col gap-2 p-4">
            <SkeletonLinea className="h-10" />
            <SkeletonLinea className="h-10" />
            <SkeletonLinea className="h-10" />
          </div>
        ) : null}
        {data && items.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-muted">
            {hayFiltros ? "No hay comprobantes con esos filtros." : "No hay comprobantes todavía."}
          </p>
        ) : null}
        {items.length > 0 ? (
          <TablaComprobantes
            items={items}
            perfil={perfil}
            onVerPdf={(c) => verPdf(c.archivo_nombre ?? c.numero, c.pdf_url)}
            onVerFirma={(c) =>
              c.firma_url && setModal({ tipo: "visor", titulo: `Firma de ${c.responsable_nombre ?? c.numero}`, url: c.firma_url, formato: "imagen" })
            }
            {...manejadores}
          />
        ) : null}
        {data && items.length < data.total ? (
          <div className="flex justify-center border-t border-line p-3">
            <button type="button" onClick={() => setLimite((l) => l + TANDA)} className={claseBoton("secundario")}>
              Cargar más
            </button>
          </div>
        ) : null}
      </Panel>

      {modal?.tipo === "visor" ? <ModalVisor titulo={modal.titulo} url={modal.url} tipo={modal.formato} onCerrar={cerrar} /> : null}
      {modal?.tipo === "historial" ? <ModalHistorial comprobanteId={modal.id} titulo={modal.titulo} onCerrar={cerrar} /> : null}
      {modal?.tipo === "confirmar" && usuario ? (
        <ModalConfirmarComprobante
          comprobante={modal.comprobante}
          onCerrar={cerrar}
          onHecho={hecho}
        />
      ) : null}
      {modal?.tipo === "devolver" ? <ModalDevolver comprobante={modal.comprobante} onCerrar={cerrar} onHecho={hecho} /> : null}
      {modal?.tipo === "reenviar" ? (
        <ModalReenviar comprobante={modal.comprobante} puntos={puntos ?? []} onCerrar={cerrar} onHecho={hecho} />
      ) : null}
      {modal?.tipo === "editar" ? (
        <ModalEditarBorrador traslado={modal.traslado} puntos={puntos ?? []} onCerrar={cerrar} onHecho={hecho} />
      ) : null}
      {modal?.tipo === "eliminar" ? (
        <ModalEliminarTraslado trasladoId={modal.trasladoId} numero={modal.numero} onCerrar={cerrar} onHecho={hecho} />
      ) : null}
    </main>
  );
}
