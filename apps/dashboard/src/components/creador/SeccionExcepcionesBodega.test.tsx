import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SWRConfig } from "swr";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ErrorAdmin, type ExcepcionBodegaAdmin } from "@/lib/api";
import { SeccionExcepcionesBodega } from "./SeccionExcepcionesBodega";

const api = vi.hoisted(() => ({
  fetchExcepcionesBodegaAdmin: vi.fn(),
  crearExcepcionBodega: vi.fn(),
  actualizarExcepcionBodega: vi.fn(),
}));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  ...api,
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const excepcion = (parcial: Partial<ExcepcionBodegaAdmin>): ExcepcionBodegaAdmin => ({
  referencia: "ABC123",
  descripcion: "Sal granulada",
  activo: true,
  creado_at: "2026-12-01T10:00:00Z",
  origen: "creador",
  creado_por: "ana",
  ...parcial,
});

const lista = [
  excepcion({}),
  excepcion({ referencia: "XYZ9", descripcion: "", activo: false, origen: "app", creado_por: "Luis Perez" }),
];

const montar = () =>
  render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
      <SeccionExcepcionesBodega />
    </SWRConfig>
  );

const fila = (referencia: string) => screen.getByText(referencia).closest("li") as HTMLElement;

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  api.fetchExcepcionesBodegaAdmin.mockResolvedValue(lista);
  api.crearExcepcionBodega.mockResolvedValue(excepcion({}));
  api.actualizarExcepcionBodega.mockResolvedValue(excepcion({}));
  toast.success.mockReset();
  toast.error.mockReset();
});

describe("SeccionExcepcionesBodega", () => {
  it("muestra el origen, quien la creo y la fecha de cada excepcion", async () => {
    montar();
    await screen.findByText("ABC123");
    const a = within(fila("ABC123"));
    expect(a.getByText("Creador")).toBeInTheDocument();
    expect(a.getByText("ana")).toBeInTheDocument();
    expect(a.getByText(/2026/)).toBeInTheDocument();
    const b = within(fila("XYZ9"));
    expect(b.getByText("Aprendida en la app")).toBeInTheDocument();
    expect(b.getByText("Luis Perez")).toBeInTheDocument();
  });

  it("muestra el titulo, la ayuda y las referencias con su estado", async () => {
    montar();
    await screen.findByText("ABC123");
    expect(screen.getByText("Productos de bodega (excepciones)")).toBeInTheDocument();
    expect(
      screen.getByText(/Referencias de SysCafé que cuentan como producto de bodega aunque su unidad no sea BULTO, KILO, LIBRA, CUARTO, ROLLO o @RROBA\. El agente las toma en el siguiente minuto\./)
    ).toBeInTheDocument();
    expect(within(fila("ABC123")).getByText("Sal granulada")).toBeInTheDocument();
    expect(within(fila("ABC123")).getByText("Activo")).toBeInTheDocument();
    expect(within(fila("XYZ9")).getByText("Inactivo")).toBeInTheDocument();
  });

  it("agrega una referencia en mayusculas con su descripcion", async () => {
    montar();
    await screen.findByText("ABC123");
    await userEvent.type(screen.getByLabelText("Referencia"), "  nueva1 ");
    await userEvent.type(screen.getByLabelText("Descripción (opcional)"), " Café ");
    await userEvent.click(screen.getByRole("button", { name: "Agregar" }));
    await waitFor(() => expect(api.crearExcepcionBodega).toHaveBeenCalledWith({ referencia: "NUEVA1", descripcion: "Café" }));
    expect(toast.success).toHaveBeenCalledWith("Excepción agregada");
  });

  it("no deja agregar sin referencia", async () => {
    montar();
    await screen.findByText("ABC123");
    expect(screen.getByRole("button", { name: "Agregar" })).toBeDisabled();
  });

  it("muestra el error del backend cuando la referencia ya existe", async () => {
    api.crearExcepcionBodega.mockRejectedValue(
      new ErrorAdmin("La referencia ABC123 ya existe; actívala desde la lista.", 409)
    );
    montar();
    await screen.findByText("ABC123");
    await userEvent.type(screen.getByLabelText("Referencia"), "abc123");
    await userEvent.click(screen.getByRole("button", { name: "Agregar" }));
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("La referencia ABC123 ya existe; actívala desde la lista.")
    );
  });

  it("edita la descripcion", async () => {
    montar();
    await screen.findByText("ABC123");
    await userEvent.click(within(fila("ABC123")).getByRole("button", { name: "Editar" }));
    const campo = screen.getByLabelText("Descripción de la referencia");
    await userEvent.clear(campo);
    await userEvent.type(campo, " Sal fina ");
    await userEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(api.actualizarExcepcionBodega).toHaveBeenCalledWith("ABC123", { descripcion: "Sal fina" }));
    expect(toast.success).toHaveBeenCalledWith("Excepción actualizada");
  });

  it("desactiva y activa, y no ofrece eliminar", async () => {
    montar();
    await screen.findByText("ABC123");
    expect(within(fila("ABC123")).queryByRole("button", { name: /Eliminar/ })).toBeNull();
    await userEvent.click(within(fila("ABC123")).getByRole("button", { name: "Desactivar" }));
    await waitFor(() => expect(api.actualizarExcepcionBodega).toHaveBeenCalledWith("ABC123", { activo: false }));
    await userEvent.click(within(fila("XYZ9")).getByRole("button", { name: "Activar" }));
    await waitFor(() => expect(api.actualizarExcepcionBodega).toHaveBeenCalledWith("XYZ9", { activo: true }));
  });
});
