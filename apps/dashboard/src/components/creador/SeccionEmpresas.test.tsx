import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SWRConfig } from "swr";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ErrorAdmin, type EmpresaAdmin } from "@/lib/api";
import { SeccionEmpresas } from "./SeccionEmpresas";

const api = vi.hoisted(() => ({
  fetchEmpresasAdmin: vi.fn(),
  crearEmpresa: vi.fn(),
  actualizarEmpresa: vi.fn(),
}));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  ...api,
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const empresa = (parcial: Partial<EmpresaAdmin>): EmpresaAdmin => ({
  id: "e1",
  nombre: "Fabian Paez",
  nit: "74439231-1",
  activo: true,
  creado_at: "2026-11-01T10:00:00Z",
  ...parcial,
});

const lista = [
  empresa({}),
  empresa({ id: "e2", nombre: "Sandra Paez - Agroveterinaria", nit: "1053323036-5" }),
  empresa({ id: "e3", nombre: "Vieja SAS", nit: "900111222-3", activo: false }),
];

const montar = () =>
  render(
    <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
      <SeccionEmpresas />
    </SWRConfig>
  );

const fila = (nombre: string) => screen.getByText(nombre).closest("li") as HTMLElement;

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  api.fetchEmpresasAdmin.mockResolvedValue(lista);
  api.crearEmpresa.mockResolvedValue(empresa({}));
  api.actualizarEmpresa.mockResolvedValue(empresa({}));
  toast.success.mockReset();
  toast.error.mockReset();
});

describe("SeccionEmpresas", () => {
  it("lista las empresas con su NIT y estado, incluidas las inactivas", async () => {
    montar();
    await screen.findByText("Fabian Paez");
    expect(within(fila("Fabian Paez")).getByText(/NIT 74439231-1/)).toBeInTheDocument();
    expect(within(fila("Fabian Paez")).getByText("Activo")).toBeInTheDocument();
    expect(within(fila("Vieja SAS")).getByText("Inactivo")).toBeInTheDocument();
  });

  it("agrega una empresa con nombre y NIT", async () => {
    montar();
    await screen.findByText("Fabian Paez");
    const form = screen.getByRole("group", { name: "Agregar empresa" });
    await userEvent.type(within(form).getByLabelText("Nombre"), "  Nueva  Empresa ");
    await userEvent.type(within(form).getByLabelText("NIT"), "900.123.456-7");
    await userEvent.click(within(form).getByRole("button", { name: "Agregar empresa" }));
    await waitFor(() => expect(api.crearEmpresa).toHaveBeenCalledWith({ nombre: "Nueva Empresa", nit: "900123456-7" }));
    expect(toast.success).toHaveBeenCalledWith("Empresa agregada");
  });

  it("no deja agregar con un NIT invalido", async () => {
    montar();
    await screen.findByText("Fabian Paez");
    const form = screen.getByRole("group", { name: "Agregar empresa" });
    await userEvent.type(within(form).getByLabelText("Nombre"), "X");
    await userEvent.type(within(form).getByLabelText("NIT"), "12345");
    expect(within(form).getByRole("button", { name: "Agregar empresa" })).toBeDisabled();
  });

  it("un NIT repetido muestra el error del backend", async () => {
    api.crearEmpresa.mockRejectedValue(new ErrorAdmin("Ya existe una empresa con ese NIT", 409));
    montar();
    await screen.findByText("Fabian Paez");
    const form = screen.getByRole("group", { name: "Agregar empresa" });
    await userEvent.type(within(form).getByLabelText("Nombre"), "Otra");
    await userEvent.type(within(form).getByLabelText("NIT"), "74439231-1");
    await userEvent.click(within(form).getByRole("button", { name: "Agregar empresa" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Ya existe una empresa con ese NIT"));
  });

  it("edita nombre y NIT enviando solo lo que cambio", async () => {
    montar();
    await screen.findByText("Fabian Paez");
    await userEvent.click(within(fila("Fabian Paez")).getByRole("button", { name: "Editar" }));
    const nombre = screen.getByLabelText("Nombre de la empresa");
    await userEvent.clear(nombre);
    await userEvent.type(nombre, "Fabian Paez SAS");
    await userEvent.click(screen.getByRole("button", { name: "Guardar" }));
    await waitFor(() => expect(api.actualizarEmpresa).toHaveBeenCalledWith("e1", { nombre: "Fabian Paez SAS" }));
    expect(toast.success).toHaveBeenCalledWith("Empresa actualizada");
  });

  it("desactiva y reactiva, y no ofrece eliminar", async () => {
    montar();
    await screen.findByText("Fabian Paez");
    expect(within(fila("Fabian Paez")).queryByRole("button", { name: /Eliminar/ })).toBeNull();
    await userEvent.click(within(fila("Fabian Paez")).getByRole("button", { name: "Desactivar" }));
    await waitFor(() => expect(api.actualizarEmpresa).toHaveBeenCalledWith("e1", { activo: false }));
    await userEvent.click(within(fila("Vieja SAS")).getByRole("button", { name: "Activar" }));
    await waitFor(() => expect(api.actualizarEmpresa).toHaveBeenCalledWith("e3", { activo: true }));
  });
});
