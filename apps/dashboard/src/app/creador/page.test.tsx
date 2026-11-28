import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import CreadorPage from "./page";

const api = vi.hoisted(() => ({ eliminarTodasLasEntregas: vi.fn() }));
vi.mock("@/lib/api", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api")>()),
  ...api,
}));

const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const sesion = vi.hoisted(() => ({ esAdmin: true, puedeEditar: true }));
vi.mock("@/lib/SesionProvider", () => ({ useSesion: () => sesion }));

// Las secciones piden datos propios: aqui solo importa la zona de peligro.
vi.mock("@/components/creador/SeccionSedes", () => ({ SeccionSedes: () => <div>sedes</div> }));
vi.mock("@/components/creador/SeccionEmpleados", () => ({ SeccionEmpleados: () => null }));
vi.mock("@/components/creador/SeccionPuntos", () => ({ SeccionPuntos: () => null }));
vi.mock("@/components/creador/SeccionReceptores", () => ({ SeccionReceptores: () => null }));
vi.mock("@/components/creador/SeccionTipos", () => ({ SeccionTipos: () => null }));
vi.mock("@/components/creador/SeccionUsuariosDashboard", () => ({ SeccionUsuariosDashboard: () => null }));

beforeEach(() => {
  api.eliminarTodasLasEntregas.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
  sesion.esAdmin = true;
});

describe("administracion: zona de peligro", () => {
  it("solo la ve el admin", async () => {
    sesion.esAdmin = false;
    render(<CreadorPage />);
    await screen.findByText("Administración", { selector: "h1" });
    expect(screen.queryByText("Zona de peligro")).toBeNull();
  });

  it("limpieza total: pide la palabra, borra y muestra el resultado", async () => {
    api.eliminarTodasLasEntregas.mockResolvedValue({ entregas_borradas: 3, logs_borrados: 9 });
    render(<CreadorPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Eliminar todos los productos" }));
    await userEvent.type(screen.getByLabelText(/Escribe/), "ELIMINAR TODO");
    await userEvent.click(screen.getByRole("button", { name: "Eliminar todo" }));
    await waitFor(() => expect(api.eliminarTodasLasEntregas).toHaveBeenCalledOnce());
    expect(toast.success).toHaveBeenCalledWith("Se eliminaron 3 entregas y 9 logs");
    expect(await screen.findByText(/Última limpieza: 3 entregas y 9 logs borrados/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Escribe/)).toBeNull();
  });

  it("sin escribir la palabra no se llama al backend", async () => {
    render(<CreadorPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Eliminar todos los productos" }));
    expect(screen.getByRole("button", { name: "Eliminar todo" })).toBeDisabled();
    expect(api.eliminarTodasLasEntregas).not.toHaveBeenCalled();
  });
});
