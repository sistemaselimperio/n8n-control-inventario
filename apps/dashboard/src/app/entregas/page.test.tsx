import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SWRConfig } from "swr";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Entrega } from "@/lib/api";
import EntregasPage from "./page";

const nav = vi.hoisted(() => ({ replace: vi.fn(), params: new URLSearchParams() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: nav.replace }),
  usePathname: () => "/entregas",
  useSearchParams: () => nav.params,
}));

const api = vi.hoisted(() => ({
  descargarExport: vi.fn(),
  fetchEntregas: vi.fn(),
  fetchLogs: vi.fn(),
  fetchSedes: vi.fn(),
  fetchSyscafeEstado: vi.fn(),
}));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  ...api,
}));

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const sesion = vi.hoisted(() => ({ esAdmin: true, puedeEditar: true }));
vi.mock("@/lib/SesionProvider", () => ({ useSesion: () => sesion }));

// El Realtime se prueba aparte (useEntregasEnVivo.test.tsx).
vi.mock("@/lib/useEntregasEnVivo", () => ({
  useEntregasEnVivo: () => ({ enVivo: false, refreshInterval: 0 }),
}));

const entrega = (p: Partial<Entrega>): Entrega => ({
  id: "e1",
  tipo: "FEI",
  indicativo_numero: "100",
  sede_origen_id: "s1",
  sede_origen_nombre: "Sede Centro",
  items: [{ id: "i1", descripcion: "Arroz", cantidad_entregada: 0, cantidad_pendiente: 3 }],
  estado: "procesada",
  operador_id: "op1",
  operador_nombre: "Luis",
  operador_rol: "operador",
  bodeguero_id: null,
  bodeguero_nombre: null,
  confianza_ia: {},
  evidencia_url: "https://fotos.test/1.jpg",
  evidencia_creacion_url: null,
  traslado_tipo: null,
  traslado_indicativo_numero: null,
  capturado_at: "2026-10-01T12:00:00Z",
  nota_general: null,
  ...p,
});

const DATOS: Entrega[] = [
  entrega({ id: "e1", indicativo_numero: "100" }),
  entrega({
    id: "e2",
    tipo: "RM3",
    indicativo_numero: "200",
    items: [{ id: "i2", descripcion: "Aceite", cantidad_entregada: 2, cantidad_pendiente: 0 }],
  }),
  entrega({ id: "e3", indicativo_numero: "300", estado: "pendiente_revision" }),
  entrega({
    id: "e4",
    indicativo_numero: "400",
    items: [{ id: "i4", descripcion: "Jabon", cantidad_entregada: 0, cantidad_pendiente: 5, es_bodega: false }],
  }),
];

const montar = () =>
  render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
      <EntregasPage />
    </SWRConfig>,
  );

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  api.fetchEntregas.mockResolvedValue(DATOS);
  api.fetchLogs.mockResolvedValue([]);
  api.fetchSedes.mockResolvedValue([{ id: "s1", nombre: "Sede Centro" }]);
  api.descargarExport.mockResolvedValue(undefined);
  api.fetchSyscafeEstado.mockResolvedValue({ ultima_revision: null, documentos_recibidos: 0 });
  toast.success.mockReset();
  toast.error.mockReset();
  nav.replace.mockReset();
  nav.params = new URLSearchParams();
  sesion.esAdmin = true;
  sesion.puedeEditar = true;
});

const tabla = () => screen.getByRole("table");

describe("pagina de entregas: estados de carga", () => {
  it("muestra las entregas del backend", async () => {
    montar();
    await waitFor(() => expect(within(tabla()).getAllByRole("row").length).toBeGreaterThan(3));
    expect(within(tabla()).getByText("200")).toBeInTheDocument();
  });

  it("sin entregas muestra el estado vacio", async () => {
    api.fetchEntregas.mockResolvedValue([]);
    montar();
    expect(await screen.findByText("Sin entregas todavía.")).toBeInTheDocument();
  });

  it("si el backend falla muestra el aviso con la URL y el motivo", async () => {
    api.fetchEntregas.mockRejectedValue(new Error("/entregas respondio 500"));
    montar();
    expect(await screen.findByText(/No se pudo conectar con el backend \(http:\/\/api\.test\)/)).toHaveTextContent(
      "/entregas respondio 500",
    );
  });
});

describe("pagina de entregas: filtros de la URL", () => {
  it("?estado=revision deja solo las pendientes de revision", async () => {
    nav.params = new URLSearchParams("estado=revision");
    montar();
    await waitFor(() => expect(within(tabla()).getByText("300")).toBeInTheDocument());
    expect(within(tabla()).queryByText("100")).toBeNull();
    expect(within(tabla()).queryByText("200")).toBeNull();
  });

  it("?estado=procesada deja solo las completas", async () => {
    nav.params = new URLSearchParams("estado=procesada");
    montar();
    await waitFor(() => expect(within(tabla()).getByText("200")).toBeInTheDocument());
    expect(within(tabla()).queryByText("100")).toBeNull();
    expect(within(tabla()).queryByText("300")).toBeNull();
  });

  it("las facturas sin productos de bodega no salen en Todas ni en Sin terminar", async () => {
    montar();
    await waitFor(() => expect(within(tabla()).getByText("100")).toBeInTheDocument());
    expect(within(tabla()).queryByText("400")).toBeNull();
  });

  it("?estado=sinbodega lista solo las facturas sin productos de bodega", async () => {
    nav.params = new URLSearchParams("estado=sinbodega");
    montar();
    await waitFor(() => expect(within(tabla()).getByText("400")).toBeInTheDocument());
    expect(within(tabla()).queryByText("100")).toBeNull();
    expect(within(tabla()).queryByText("200")).toBeNull();
  });

  it("la pestaña Sin productos de bodega muestra su conteo", async () => {
    montar();
    const pestana = await screen.findByRole("button", { name: /Sin productos de bodega/ });
    expect(pestana).toHaveTextContent("1");
  });

  it("?flujo=remisiones deja solo RM3/RM2/RSF", async () => {
    nav.params = new URLSearchParams("flujo=remisiones");
    montar();
    await waitFor(() => expect(within(tabla()).getByText("200")).toBeInTheDocument());
    expect(within(tabla()).queryByText("100")).toBeNull();
  });

  it("un valor desconocido en la URL equivale a sin filtro", async () => {
    nav.params = new URLSearchParams("estado=raro&flujo=otro");
    montar();
    await waitFor(() => expect(within(tabla()).getByText("100")).toBeInTheDocument());
    expect(within(tabla()).getByText("200")).toBeInTheDocument();
    expect(within(tabla()).getByText("300")).toBeInTheDocument();
  });
});

describe("pagina de entregas: barra de filtros", () => {
  const pestana = (nombre: RegExp) =>
    within(screen.getByRole("group", { name: "Estado" })).getByRole("button", { name: nombre });
  const filtro = (nombre: string) => screen.getByRole("button", { name: new RegExp(`^${nombre}:`) });
  async function elegir(nombre: string, opcion: RegExp) {
    if (!screen.queryByRole("menu", { name: nombre })) await userEvent.click(filtro(nombre));
    await userEvent.click(within(screen.getByRole("menu", { name: nombre })).getByRole("menuitemradio", { name: opcion }));
  }

  it("las pestañas de estado muestran su conteo y cambian el filtro de la URL", async () => {
    montar();
    await waitFor(() => expect(pestana(/^Todas/)).toHaveTextContent("3"));
    expect(pestana(/^En revisión/)).toHaveTextContent("1");
    expect(pestana(/^Sin terminar/)).toHaveTextContent("1");
    expect(pestana(/^Procesadas/)).toHaveTextContent("1");
    expect(pestana(/^Todas/)).toHaveAttribute("aria-pressed", "true");
    await userEvent.click(pestana(/^En revisión/));
    expect(nav.replace).toHaveBeenLastCalledWith(expect.stringContaining("estado=revision"), expect.anything());
  });

  it("el menu Flujo cambia el filtro de la URL", async () => {
    montar();
    await within(tabla()).findByText("100");
    await elegir("Flujo", /^Remisiones$/);
    expect(nav.replace).toHaveBeenLastCalledWith(expect.stringContaining("flujo=remisiones"), expect.anything());
  });

  it("Sede y Fecha viajan al backend; Limpiar filtros los quita", async () => {
    montar();
    await within(tabla()).findByText("100");
    expect(screen.queryByRole("button", { name: "Limpiar filtros" })).toBeNull();
    await elegir("Sede", /^Sede Centro$/);
    await waitFor(() =>
      expect(api.fetchEntregas).toHaveBeenLastCalledWith(expect.objectContaining({ sedeId: "s1" })),
    );
    await elegir("Fecha", /^Hoy$/);
    expect(filtro("Fecha")).toHaveTextContent("Hoy");
    await waitFor(() =>
      expect(api.fetchEntregas).toHaveBeenLastCalledWith(
        expect.objectContaining({ sedeId: "s1", desde: expect.any(String), hasta: expect.any(String) }),
      ),
    );
    await userEvent.click(screen.getByRole("button", { name: "Limpiar filtros" }));
    expect(filtro("Sede")).toHaveTextContent("Todas");
    expect(filtro("Fecha")).toHaveTextContent("Todas");
    expect(screen.queryByRole("button", { name: "Limpiar filtros" })).toBeNull();
  });
});

describe("pagina de entregas: busqueda y revision", () => {
  it("la busqueda va al backend con debounce y se trae el filtro", async () => {
    montar();
    await waitFor(() => expect(api.fetchEntregas).toHaveBeenCalled());
    await userEvent.type(screen.getByPlaceholderText(/Buscar por tipo/), "FEI 10");
    await waitFor(() => expect(api.fetchEntregas).toHaveBeenCalledWith(expect.objectContaining({ busqueda: "FEI 10", limit: 150 })), {
      timeout: 3000,
    });
    // No se mando una peticion por cada tecla.
    const conBusqueda = api.fetchEntregas.mock.calls.filter(([o]) => o?.busqueda);
    expect(conBusqueda).toHaveLength(1);
  });

  it("clic en una fila pendiente abre la revision y otro clic la cierra", async () => {
    montar();
    const celda = await within(tabla()).findByText("100");
    await userEvent.click(celda);
    expect(await screen.findByText("Revisa estos campos antes de aprobar:")).toBeInTheDocument();
    await userEvent.click(celda);
    expect(screen.queryByText("Revisa estos campos antes de aprobar:")).toBeNull();
  });
});

describe("pagina de entregas: exportar", () => {
  it.each([
    ["Reporte mensual", "xlsx"],
    ["Descargar CSV", "csv"],
  ])("%s pide el formato %s", async (etiqueta, formato) => {
    montar();
    await userEvent.click(screen.getByRole("button", { name: new RegExp(etiqueta.replace(/[()]/g, "\\$&")) }));
    await waitFor(() => expect(api.descargarExport).toHaveBeenCalledWith(formato));
  });

  it("mientras descarga bloquea ambos botones y los libera al terminar", async () => {
    let terminar: () => void = () => {};
    api.descargarExport.mockReturnValue(new Promise<void>((r) => (terminar = r)));
    montar();
    await userEvent.click(screen.getByRole("button", { name: /Descargar CSV/ }));
    expect(await screen.findByRole("button", { name: "Descargando…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Reporte mensual/ })).toBeDisabled();
    terminar();
    await waitFor(() => expect(screen.getByRole("button", { name: /Descargar CSV/ })).toBeEnabled());
    expect(screen.getByRole("button", { name: /Reporte mensual/ })).toBeEnabled();
  });

  it("si falla avisa con el mensaje del backend y vuelve a habilitar", async () => {
    api.descargarExport.mockRejectedValue(new Error("Sin sesion"));
    montar();
    await userEvent.click(screen.getByRole("button", { name: /Reporte mensual/ }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Sin sesion"));
    expect(screen.getByRole("button", { name: /Reporte mensual/ })).toBeEnabled();
  });
});

describe("pagina de entregas: hallazgo y por revisar", () => {
  it("el encabezado resume lo que hay por revisar y la tarjeta lista la entrega", async () => {
    montar();
    expect(await screen.findByText("1 por revisar")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Entregas" }).parentElement).toHaveTextContent(
      /1 por revisar · la más antigua de las/,
    );
    const bloque = screen.getByRole("heading", { name: /Por revisar/ }).closest("section")!;
    expect(within(bloque).getByText("300")).toBeInTheDocument();
    expect(within(bloque).queryByRole("button", { name: "Ver todas" })).toBeNull();
  });

  it("Revisar abre la misma revision en linea que el clic en la fila", async () => {
    montar();
    const bloque = (await screen.findByRole("heading", { name: /Por revisar/ })).closest("section")!;
    await userEvent.click(within(bloque).getByRole("button", { name: /Revisar/ }));
    expect(await screen.findByText("Revisa estos campos antes de aprobar:")).toBeInTheDocument();
  });

  it("Revisar pendientes filtra el historial por revision", async () => {
    montar();
    await userEvent.click(await screen.findByRole("button", { name: "Revisar pendientes" }));
    expect(nav.replace).toHaveBeenLastCalledWith(expect.stringContaining("estado=revision"), expect.anything());
  });

  it("sin entregas por revisar la tarjeta dice Nada por revisar y no hay boton primario", async () => {
    api.fetchEntregas.mockResolvedValue([DATOS[0], DATOS[1]]);
    montar();
    expect(await screen.findByText("1 entrega sin terminar")).toBeInTheDocument();
    expect(screen.getByText("Nada por revisar")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Revisar pendientes" })).toBeNull();
  });

  it("?buscar= rellena el buscador del historial y lo manda al backend", async () => {
    nav.params = new URLSearchParams("buscar=FEI%2010254");
    montar();
    expect(screen.getByPlaceholderText(/Buscar por tipo/)).toHaveValue("FEI 10254");
    await waitFor(
      () => expect(api.fetchEntregas).toHaveBeenCalledWith(expect.objectContaining({ busqueda: "FEI 10254" })),
      { timeout: 3000 },
    );
  });
});
