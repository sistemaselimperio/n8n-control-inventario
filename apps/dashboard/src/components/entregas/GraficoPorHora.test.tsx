import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { Entrega } from "@/lib/api";
import { GraficoPorHora, contarPorHora } from "./GraficoPorHora";

const AHORA = new Date(2026, 10, 28, 15, 0, 0);
const en = (dia: number, hora: number, id: string) =>
  ({ id, capturado_at: new Date(2026, 10, dia, hora, 10).toISOString() }) as Entrega;

describe("contarPorHora", () => {
  it("cuenta hoy por hora y separa ayer", () => {
    const r = contarPorHora([en(28, 9, "a"), en(28, 9, "b"), en(28, 14, "c"), en(27, 9, "d")], AHORA);
    expect(r.hoy).toEqual({ 9: 2, 14: 1 });
    expect(r.ayer).toEqual({ 9: 1 });
    expect(r.totalHoy).toBe(3);
    expect(r.mostrarAyer).toBe(true);
  });

  it("no muestra ayer si no hay entregas de ayer", () => {
    expect(contarPorHora([en(28, 9, "a")], AHORA).mostrarAyer).toBe(false);
  });
});

describe("GraficoPorHora", () => {
  it("sin entregas de hoy muestra el estado vacio", () => {
    render(<GraficoPorHora entregas={[]} />);
    expect(screen.getByText("Sin entregas registradas hoy")).toBeInTheDocument();
  });
});
