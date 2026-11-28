import { render } from "@testing-library/react";
import type { ReactElement } from "react";
import { describe, expect, it } from "vitest";
import { perfilTraslados, type PerfilTraslados } from "@/lib/traslados";
import { ResumenAtencion } from "./ResumenAtencion";

const base = { id: "u", usuario: "u", nombre: "U", cedula: null, area: "traslados" as const };
const ENCARGADA: PerfilTraslados = perfilTraslados({ ...base, rol: "supervisor", punto_id: null });
const PUNTO: PerfilTraslados = perfilTraslados({ ...base, rol: "supervisor", punto_id: "p1" });

const texto = (nodo: ReactElement) => {
  const { container } = render(nodo);
  return container.textContent;
};

describe("ResumenAtencion", () => {
  it("junta borradores, devueltos y pendientes", () => {
    expect(texto(<ResumenAtencion perfil={ENCARGADA} borradores={2} devueltos={1} pendientes={5} />)).toBe(
      "2 borradores por enviar · 1 devuelto · 5 pendientes de confirmar",
    );
  });

  it("las cifras mayores que cero van en negrita ambar", () => {
    const { container } = render(<ResumenAtencion perfil={ENCARGADA} borradores={1} devueltos={0} pendientes={0} />);
    const b = container.querySelectorAll("b");
    expect(b).toHaveLength(1);
    expect(b[0]).toHaveClass("text-warn", "font-semibold");
  });

  it("sin nada que atender dice Todo al día, pero solo cuando ya cargó todo", () => {
    expect(texto(<ResumenAtencion perfil={ENCARGADA} borradores={0} devueltos={0} pendientes={0} />)).toBe("Todo al día");
    expect(texto(<ResumenAtencion perfil={ENCARGADA} borradores={0} pendientes={0} />)).toBe("");
  });

  it("el punto ve cuántos comprobantes debe confirmar en su punto", () => {
    expect(texto(<ResumenAtencion perfil={PUNTO} pendientes={4} />)).toBe("4 comprobantes por confirmar en tu punto");
    expect(texto(<ResumenAtencion perfil={PUNTO} pendientes={1} />)).toBe("1 comprobante por confirmar en tu punto");
    expect(texto(<ResumenAtencion perfil={PUNTO} pendientes={0} />)).toBe("Todo al día");
  });
});
