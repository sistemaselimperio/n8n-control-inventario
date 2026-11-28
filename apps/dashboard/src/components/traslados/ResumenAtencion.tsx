// Linea del encabezado de /traslados: dice de un vistazo que necesita atencion,
// con las cifras en negrita ambar cuando son mayores que cero. Se arma solo con
// conteos que la pagina ya cargo; una cifra `undefined` es "todavia sin cargar".

import { Fragment, type ReactNode } from "react";
import type { PerfilTraslados } from "@/lib/traslados";

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

function Cifra({ children }: { children: ReactNode }) {
  return <b className="font-semibold text-warn">{children}</b>;
}

export function ResumenAtencion({
  perfil,
  borradores,
  devueltos,
  pendientes,
}: {
  perfil: PerfilTraslados;
  borradores?: number;
  devueltos?: number;
  pendientes?: number;
}) {
  if (perfil.tipo === "punto") {
    if (pendientes === undefined) return null;
    if (pendientes === 0) return <>Todo al día</>;
    return (
      <>
        <Cifra>{plural(pendientes, "comprobante", "comprobantes")}</Cifra> por confirmar en tu punto
      </>
    );
  }

  const partes: ReactNode[] = [];
  if (perfil.gestiona && borradores) {
    partes.push(
      <>
        <Cifra>{plural(borradores, "borrador", "borradores")}</Cifra> por enviar
      </>,
    );
  }
  if (perfil.gestiona && devueltos) {
    partes.push(<Cifra>{plural(devueltos, "devuelto", "devueltos")}</Cifra>);
  }
  if (pendientes) {
    partes.push(
      <>
        <Cifra>{plural(pendientes, "pendiente", "pendientes")}</Cifra> de confirmar
      </>,
    );
  }

  if (partes.length === 0) {
    // Solo se afirma "todo al día" cuando ya cargaron todas las cifras que cuentan.
    const necesarias = perfil.gestiona ? [borradores, devueltos, pendientes] : [pendientes];
    return necesarias.every((n) => n !== undefined) ? <>Todo al día</> : null;
  }
  return (
    <>
      {partes.map((p, i) => (
        <Fragment key={i}>
          {i > 0 ? " · " : null}
          {p}
        </Fragment>
      ))}
    </>
  );
}
