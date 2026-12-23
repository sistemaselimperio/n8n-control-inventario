import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { SWRConfig } from "swr";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IndicadorSyscafe, evaluarRevisionSyscafe } from "./IndicadorSyscafe";

const api = vi.hoisted(() => ({ fetchSyscafeEstado: vi.fn() }));
vi.mock("@/lib/api", () => api);

const AHORA = new Date("2026-12-23T20:10:00Z");
const hace = (min: number) => new Date(AHORA.getTime() - min * 60_000).toISOString();

describe("evaluarRevisionSyscafe", () => {
  it("menos de 1 minuto", () => {
    expect(evaluarRevisionSyscafe(hace(0.5), AHORA)).toEqual({
      estado: "ok",
      texto: "SysCafé revisado hace menos de 1 min",
    });
  });

  it("minutos, dentro del umbral", () => {
    expect(evaluarRevisionSyscafe(hace(5), AHORA)).toEqual({
      estado: "ok",
      texto: "SysCafé revisado hace 5 min",
    });
  });

  it("pasado el umbral queda atrasado", () => {
    expect(evaluarRevisionSyscafe(hace(6), AHORA)).toEqual({
      estado: "atrasado",
      texto: "SysCafé sin revisar hace 6 min — revise el PC del agente",
    });
  });

  it("horas y días", () => {
    expect(evaluarRevisionSyscafe(hace(180), AHORA).texto).toContain("hace 3 h");
    expect(evaluarRevisionSyscafe(hace(3 * 1440), AHORA).texto).toContain("hace 3 días");
  });

  it("sin revisión reportada", () => {
    expect(evaluarRevisionSyscafe(null, AHORA)).toEqual({
      estado: "sin_reporte",
      texto: "SysCafé aún no ha reportado — revise el PC del agente",
    });
  });

  it("una hora en el futuro (reloj desfasado) cuenta como menos de 1 min", () => {
    expect(evaluarRevisionSyscafe(hace(-2), AHORA).texto).toBe("SysCafé revisado hace menos de 1 min");
  });
});

describe("IndicadorSyscafe", () => {
  beforeEach(() => {
    api.fetchSyscafeEstado.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  const montar = () =>
    render(
      <SWRConfig value={{ provider: () => new Map(), dedupingInterval: 0 }}>
        <IndicadorSyscafe />
      </SWRConfig>,
    );

  it("muestra la última revisión", async () => {
    api.fetchSyscafeEstado.mockResolvedValue({
      ultima_revision: new Date(Date.now() - 2 * 60_000).toISOString(),
      documentos_recibidos: 88,
    });
    montar();
    expect(await screen.findByText("SysCafé revisado hace 2 min")).toBeInTheDocument();
  });

  it("avisa cuando la revisión está atrasada", async () => {
    api.fetchSyscafeEstado.mockResolvedValue({
      ultima_revision: new Date(Date.now() - 20 * 60_000).toISOString(),
      documentos_recibidos: 1,
    });
    montar();
    expect(await screen.findByText(/SysCafé sin revisar hace 20 min/)).toBeInTheDocument();
  });

  it("avisa cuando nunca ha reportado", async () => {
    api.fetchSyscafeEstado.mockResolvedValue({ ultima_revision: null, documentos_recibidos: 0 });
    montar();
    expect(await screen.findByText(/SysCafé aún no ha reportado/)).toBeInTheDocument();
  });

  it("muestra un mensaje tenue si falla la consulta", async () => {
    api.fetchSyscafeEstado.mockRejectedValue(new Error("boom"));
    montar();
    expect(await screen.findByText("No se pudo consultar SysCafé")).toBeInTheDocument();
  });

  it("el botón Actualizar vuelve a consultar", async () => {
    api.fetchSyscafeEstado.mockResolvedValue({ ultima_revision: null, documentos_recibidos: 0 });
    montar();
    await screen.findByText(/aún no ha reportado/);
    const antes = api.fetchSyscafeEstado.mock.calls.length;
    await userEvent.click(screen.getByRole("button", { name: "Actualizar" }));
    await vi.waitFor(() => expect(api.fetchSyscafeEstado.mock.calls.length).toBeGreaterThan(antes));
  });

  it("el texto envejece solo, sin nuevas peticiones", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.fetchSyscafeEstado.mockResolvedValue({
      ultima_revision: new Date(Date.now() - 4 * 60_000).toISOString(),
      documentos_recibidos: 1,
    });
    montar();
    expect(await screen.findByText("SysCafé revisado hace 4 min")).toBeInTheDocument();
    act(() => {
      vi.advanceTimersByTime(2 * 60_000);
    });
    expect(await screen.findByText(/SysCafé sin revisar hace 6 min/)).toBeInTheDocument();
  });
});
