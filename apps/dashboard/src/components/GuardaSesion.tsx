"use client";

// Guard de rutas + barra de navegacion y usuario, montado en el layout raiz. La sesion vive
// en localStorage (no en cookie), asi que el guard es del lado del cliente: no
// se renderiza nada protegido hasta saber que hay sesion, para no mostrar un
// destello del panel a quien no inicio sesion.

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import useSWR from "swr";
import { toast } from "sonner";
import { cambiarPassword, type Entrega } from "@/lib/api";
import { Logo } from "@/components/Logo";
import { useSesion } from "@/lib/SesionProvider";
import { ETIQUETA_ROL, rutaInicial, rutaPermitida, type RolDashboard } from "@/lib/sesion";

// Rutas que no exigen sesion del panel: el login y /faia (que tiene su propio
// login por PIN para empleados de FAIA).
const RUTAS_PUBLICAS = ["/login", "/faia"];

const CLAVE_LOGO_ANIMADO = "logo-animado";

const esPublica = (ruta: string) => RUTAS_PUBLICAS.some((r) => ruta === r || ruta.startsWith(`${r}/`));

export const COLOR_ROL: Record<RolDashboard, string> = {
  admin: "border-ok/50 text-ok-fg",
  supervisor: "border-info/40 text-info",
  consulta: "border-line-strong text-muted",
};

export function GuardaSesion({ children }: { children: ReactNode }) {
  const { listo, sesion } = useSesion();
  const pathname = usePathname();
  const router = useRouter();
  const publica = esPublica(pathname);

  useEffect(() => {
    if (!listo || publica || sesion) return;
    const siguiente = pathname && pathname !== "/" ? `?siguiente=${encodeURIComponent(pathname)}` : "";
    router.replace(`/login${siguiente}`);
  }, [listo, publica, sesion, pathname, router]);

  // Area: si la ruta no corresponde al area del usuario, se lo lleva a su
  // primera pagina permitida (ej. traslados -> /traslados).
  const permitida = publica || !sesion || rutaPermitida(sesion.usuario, pathname);
  useEffect(() => {
    if (!permitida && sesion) router.replace(rutaInicial(sesion.usuario));
  }, [permitida, sesion, router]);

  if (publica) return <>{children}</>;

  if (!listo || !sesion || !permitida) {
    return (
      <div className="flex min-h-screen items-center justify-center" aria-busy>
        <div className="h-2 w-24 animate-pulse rounded bg-surface-2" />
      </div>
    );
  }

  return (
    <div className="min-h-dvh flex-1 bg-page lg:grid lg:grid-cols-[228px_minmax(0,1fr)] lg:grid-rows-[48px_1fr]">
      <BarraLateral />
      <BuscadorGlobal />
      {/* La hoja: el contenido vive sobre una superficie blanca con borde fino,
          separada 8px del borde derecho e inferior de la ventana. En el celular
          la hoja es la pantalla (sin margen ni esquinas). */}
      <div className="flex min-w-0 flex-col bg-surface lg:col-start-2 lg:row-start-2 lg:mb-2 lg:mr-2 lg:rounded-2xl lg:border lg:border-line">
        {children}
      </div>
    </div>
  );
}

// Enlaces del menu principal. `soloAdmin` replica la misma regla que ya usaba
// la portada (Planificacion de turnos y Administracion solo para admin).
// `grupo` separa la operacion diaria del analisis y de la configuracion: la
// barra los muestra como bloques, con la configuracion al extremo derecho.
type GrupoNav = "operacion" | "analisis" | "configuracion";
type EnlaceNav = { href: string; etiqueta: string; grupo: GrupoNav; icono: ReactNode; soloAdmin?: boolean };

// Iconos de contorno (24x24, trazo 1.75) dibujados aqui para no sumar una
// dependencia; son decorativos: la etiqueta de texto siempre acompaña.
const ICONOS = {
  entregas: (
    <path d="m7.5 4.27 9 5.15M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16ZM3.3 7 12 12l8.7-5M12 22V12" />
  ),
  traslados: (
    <>
      <path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2M15 18H9M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.62l-3.48-4.35A1 1 0 0 0 17.52 8H14" />
      <circle cx="7" cy="18" r="2" />
      <circle cx="17" cy="18" r="2" />
    </>
  ),
  ranking: <path d="M3 3v16a2 2 0 0 0 2 2h16M18 17V9M13 17V5M8 17v-3" />,
  turnos: (
    <>
      <path d="M8 2v4M16 2v4M3 10h18" />
      <rect x="3" y="4" width="18" height="18" rx="2" />
    </>
  ),
  catalogo: (
    <path d="M12 7v14M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3Z" />
  ),
  administracion: (
    <>
      <path d="M20 7h-9M14 17H5" />
      <circle cx="17" cy="17" r="3" />
      <circle cx="7" cy="7" r="3" />
    </>
  ),
};

// Todas las secciones son pestañas visibles de la barra superior (sin menus
// desplegables). "Entregas" es la pagina principal (el antiguo "Hoy" se
// fusiono con ella).
const ENLACES_NAV: EnlaceNav[] = [
  { href: "/entregas", etiqueta: "Entregas", grupo: "operacion", icono: ICONOS.entregas },
  { href: "/traslados", etiqueta: "Traslados", grupo: "operacion", icono: ICONOS.traslados },
  { href: "/ranking", etiqueta: "Ranking", grupo: "analisis", icono: ICONOS.ranking },
  { href: "/turnos", etiqueta: "Turnos", grupo: "analisis", icono: ICONOS.turnos, soloAdmin: true },
  { href: "/productos", etiqueta: "Catálogo", grupo: "configuracion", icono: ICONOS.catalogo },
  { href: "/creador", etiqueta: "Administración", grupo: "configuracion", icono: ICONOS.administracion, soloAdmin: true },
];

function IconoNav({ children }: { children: ReactNode }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      className="h-4 w-4 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {children}
    </svg>
  );
}

// Grupos del menu, en orden. En la barra lateral cada uno lleva su rotulo; en
// la fila horizontal del celular los rotulos se ocultan y un separador fino
// divide un grupo del siguiente.
const GRUPOS_NAV: { id: GrupoNav; etiqueta: string }[] = [
  { id: "operacion", etiqueta: "Operación" },
  { id: "analisis", etiqueta: "Análisis" },
  { id: "configuracion", etiqueta: "Configuración" },
];

const SEPARADOR_GRUPO_MOVIL =
  "relative ml-1 pl-1 before:absolute before:left-0 before:top-1/2 before:h-5 before:w-px before:-translate-y-1/2 before:bg-line-strong/50 lg:ml-0 lg:pl-0 lg:before:hidden";

const esActiva = (pathname: string, href: string) => pathname === href || pathname.startsWith(`${href}/`);

const AVISO_BLOQUEADO = "Tu cuenta no tiene acceso a esta sección";

// Candado de las secciones sin permiso (el texto atenuado y el aviso
// acompañan: el icono no va solo).
function Candado() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      className="h-3.5 w-3.5 shrink-0"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M7 11V7a5 5 0 0 1 10 0v4M5 11h14a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1Z" />
    </svg>
  );
}

// Items sobre el marco salvia. Hasta lg son pestañas de una fila que hace
// scroll horizontal; desde lg son filas de 34px de la barra lateral. La activa
// lleva el relleno del marco (sin barra de color). El anillo de foco va hacia
// adentro (offset negativo) para que ningun contenedor con scroll lo recorte.
const CLASE_ITEM_NAV =
  "flex min-h-11 items-center gap-2.5 whitespace-nowrap rounded-lg px-2.5 text-sm transition-colors duration-150 focus-visible:outline-offset-[-2px] lg:min-h-[34px]";

const claseItemNav = (activo: boolean) =>
  `${CLASE_ITEM_NAV} ${
    activo ? "bg-frame-active font-medium text-ink" : "text-frame-ink hover:bg-frame-active/60"
  }`;

// Iniciales del avatar: primera letra de las dos primeras palabras del nombre.
const iniciales = (nombre: string) =>
  nombre
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("") || "?";

// Buscador global de la barra superior (solo desde lg). Ctrl/Cmd + K lo enfoca;
// Enter lleva al historial de entregas con la busqueda ya escrita. Se oculta a
// quien no puede abrir /entregas, pero la barra conserva su altura.
function BuscadorGlobal() {
  const { usuario } = useSesion();
  const router = useRouter();
  const [texto, setTexto] = useState("");
  const campoRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const alTeclear = (ev: KeyboardEvent) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "k") {
        ev.preventDefault();
        campoRef.current?.focus();
        campoRef.current?.select();
      }
    };
    window.addEventListener("keydown", alTeclear);
    return () => window.removeEventListener("keydown", alTeclear);
  }, []);

  const puede = usuario ? rutaPermitida(usuario, "/entregas") : false;
  const buscar = (ev: FormEvent) => {
    ev.preventDefault();
    const q = texto.trim();
    if (!q) return;
    router.push(`/entregas?buscar=${encodeURIComponent(q)}`);
    setTexto("");
    campoRef.current?.blur();
  };

  return (
    <header className="sticky top-0 z-20 hidden h-12 items-center justify-center bg-page pr-4 lg:col-start-2 lg:row-start-1 lg:flex">
      {puede ? (
        <form
          role="search"
          onSubmit={buscar}
          className="flex h-8 w-full max-w-[548px] items-center gap-2 rounded-lg border border-line bg-surface px-3 text-muted focus-within:outline focus-within:outline-2 focus-within:outline-ok"
        >
          <svg
            aria-hidden
            viewBox="0 0 24 24"
            className="h-4 w-4 shrink-0"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.8}
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <input
            ref={campoRef}
            type="text"
            value={texto}
            onChange={(e) => setTexto(e.target.value)}
            aria-label="Buscar documento, sede u operador"
            placeholder="Buscar documento, sede u operador"
            className="min-w-0 flex-1 bg-transparent text-sm text-ink outline-none placeholder:text-muted"
          />
          <kbd aria-hidden className="font-mono text-xs text-muted">
            Ctrl K
          </kbd>
        </form>
      ) : null}
    </header>
  );
}

// Barra de navegacion: barra lateral de 228px desde lg y, debajo de lg, una
// barra superior de 48px (logo + usuario) con las secciones en una segunda
// fila con scroll. Es un unico arbol de elementos que cambia de disposicion
// con CSS, asi la logica de bloqueo y de seccion activa no se duplica.
function BarraLateral() {
  const { usuario, logout, esAdmin } = useSesion();
  const pathname = usePathname();
  const [menuAbierto, setMenuAbierto] = useState(false);
  const [cambiando, setCambiando] = useState(false);
  // Solo lee lo que la pantalla de Entregas ya cargo (sin fetcher no pide nada):
  // si todavia no hay datos, el conteo simplemente no se muestra.
  const { data: entregasCargadas } = useSWR<Entrega[]>("entregas");
  const porRevisar = (entregasCargadas ?? []).filter((e) => e.estado === "pendiente_revision").length;
  // En pantallas angostas la fila de pestañas hace scroll: al cambiar de ruta
  // se trae la pestaña activa a la vista para que no quede escondida.
  const activaRef = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    activaRef.current?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [pathname]);
  // El logo se anima solo la primera vez que se muestra en la sesion del
  // navegador (no en cada cambio de ruta). Si sessionStorage falla, queda estatico.
  const [animarLogo] = useState(() => {
    try {
      return window.sessionStorage.getItem(CLAVE_LOGO_ANIMADO) !== "1";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      window.sessionStorage.setItem(CLAVE_LOGO_ANIMADO, "1");
    } catch {
      // Sin almacenamiento: el logo simplemente no se anima.
    }
  }, []);
  if (!usuario) return null;

  // Todas las secciones se muestran: las que el usuario no puede abrir quedan
  // bloqueadas (con candado y sin enlace) en lugar de desaparecer del menu.
  const permitido = (e: EnlaceNav) => (!e.soloAdmin || esAdmin) && rutaPermitida(usuario, e.href);
  const enlaceSimple = (e: EnlaceNav) => {
    if (!permitido(e)) {
      return (
        <li key={e.href} className="flex shrink-0">
          <span
            aria-disabled="true"
            title={AVISO_BLOQUEADO}
            className={`${CLASE_ITEM_NAV} w-full cursor-not-allowed font-medium text-frame-ink/50`}
          >
            <IconoNav>{e.icono}</IconoNav>
            {e.etiqueta}
            <Candado />
            <span className="sr-only">, sin acceso</span>
          </span>
        </li>
      );
    }
    const activa = esActiva(pathname, e.href);
    return (
      <li key={e.href} className="flex shrink-0 lg:block">
        <Link
          ref={activa ? activaRef : undefined}
          href={e.href}
          aria-current={activa ? "page" : undefined}
          className={claseItemNav(activa)}
        >
          <IconoNav>{e.icono}</IconoNav>
          {e.etiqueta}
          {e.href === "/entregas" && porRevisar > 0 ? (
            <span className="ml-1 rounded-full bg-warn-soft px-[7px] text-xs font-normal text-warn lg:ml-auto">
              {porRevisar}
              <span className="sr-only"> por revisar</span>
            </span>
          ) : null}
        </Link>
      </li>
    );
  };

  return (
    <aside className="sticky top-0 z-30 flex flex-wrap items-center gap-x-4 border-b border-line bg-page lg:row-span-2 lg:h-dvh lg:flex-col lg:flex-nowrap lg:items-stretch lg:gap-x-0 lg:gap-y-0.5 lg:self-start lg:border-b-0 lg:px-2.5 lg:pb-4 lg:pt-2.5">
      <Link
        href="/entregas"
        className="order-1 flex h-12 shrink-0 items-center gap-2.5 rounded-lg px-4 font-semibold text-ink sm:px-6 lg:mb-3.5 lg:h-10 lg:px-1.5"
        aria-label="Panel de despachos, El Imperio"
      >
        <Logo tamano="marca" animado={animarLogo} />
        El Imperio
      </Link>

      <nav
        aria-label="Principal"
        className="order-3 flex w-full overflow-x-auto border-t border-line px-1 [scrollbar-color:var(--color-line-strong)_transparent] [scrollbar-width:thin] sm:px-3 lg:order-2 lg:flex-col lg:gap-0.5 lg:overflow-x-visible lg:overflow-y-auto lg:border-t-0 lg:px-0"
      >
        {GRUPOS_NAV.map((g, i) => (
          <div
            key={g.id}
            role="group"
            aria-label={g.etiqueta}
            className={`flex shrink-0 lg:flex-col ${i > 0 ? SEPARADOR_GRUPO_MOVIL : ""}`}
          >
            <p aria-hidden className="hidden px-2.5 pb-1 pt-3.5 text-xs text-muted lg:block">
              {g.etiqueta}
            </p>
            <ul className="flex lg:flex-col lg:gap-0.5">
              {ENLACES_NAV.filter((e) => e.grupo === g.id).map(enlaceSimple)}
            </ul>
          </div>
        ))}
      </nav>

      <div className="order-2 ml-auto flex shrink-0 items-center px-4 sm:px-6 lg:order-3 lg:ml-0 lg:mt-auto lg:block lg:p-0">
        <div className="relative">
          <button
            onClick={() => setMenuAbierto((a) => !a)}
            aria-haspopup="menu"
            aria-expanded={menuAbierto}
            aria-label="Menú de usuario"
            className="flex min-h-11 w-full cursor-pointer items-center gap-2.5 rounded-full p-1 text-left transition-colors duration-150 hover:bg-frame-active/60 lg:rounded-lg lg:p-2"
          >
            <span
              aria-hidden
              className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full bg-oro text-xs font-semibold text-brand-ink"
            >
              {iniciales(usuario.nombre)}
            </span>
            <span className="hidden min-w-0 flex-1 flex-col lg:flex">
              <span className="truncate text-sm font-medium text-ink">{usuario.nombre}</span>
              <span className="truncate text-[13px] leading-tight text-muted">{ETIQUETA_ROL[usuario.rol]}</span>
            </span>
          </button>
          {menuAbierto ? (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setMenuAbierto(false)} />
              <div
                role="menu"
                className="absolute right-0 top-full z-50 mt-1 flex w-60 flex-col rounded-lg border border-line bg-surface py-1 lg:bottom-full lg:left-0 lg:right-auto lg:top-auto lg:mb-2 lg:mt-0"
              >
                <div className="flex flex-col gap-1.5 border-b border-line px-3 pb-2.5 pt-2">
                  <p className="truncate text-sm font-semibold text-ink">
                    {usuario.nombre} · @{usuario.usuario}
                  </p>
                  <span className={`w-fit rounded-full border px-2 py-0.5 text-[11px] font-medium ${COLOR_ROL[usuario.rol]}`}>
                    {ETIQUETA_ROL[usuario.rol]}
                  </span>
                </div>
                <button
                  role="menuitem"
                  onClick={() => {
                    setMenuAbierto(false);
                    setCambiando(true);
                  }}
                  className="min-h-11 cursor-pointer px-3 text-left text-sm text-soft transition-colors duration-150 hover:bg-surface-2"
                >
                  Cambiar contraseña
                </button>
                {/* Cerrar sesion va aparte y en rojo: separado de las acciones normales. */}
                <div aria-hidden className="my-1 h-px bg-line" />
                <button
                  role="menuitem"
                  onClick={logout}
                  className="min-h-11 cursor-pointer px-3 text-left text-sm font-medium text-danger-fg transition-colors duration-150 hover:bg-surface-2"
                >
                  Cerrar sesión
                </button>
              </div>
            </>
          ) : null}
        </div>
      </div>
      {/* Portal al body: el modal no debe depender del contexto de apilamiento
          (sticky + z-30) de la barra para quedar centrado sobre toda la pantalla. */}
      {cambiando ? createPortal(<ModalCambiarPassword onCerrar={() => setCambiando(false)} />, document.body) : null}
    </aside>
  );
}

const INPUT =
  "rounded-lg border border-line bg-page px-3 py-2 text-sm text-ink [color-scheme:light]";

function ModalCambiarPassword({ onCerrar }: { onCerrar: () => void }) {
  const [actual, setActual] = useState("");
  const [nueva, setNueva] = useState("");
  const [confirmar, setConfirmar] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const enviar = async (ev: FormEvent) => {
    ev.preventDefault();
    if (nueva.length < 8) return setError("La contraseña nueva debe tener al menos 8 caracteres.");
    if (nueva !== confirmar) return setError("La confirmación no coincide con la contraseña nueva.");
    setError(null);
    setEnviando(true);
    try {
      await cambiarPassword(actual, nueva);
      toast.success("Contraseña actualizada");
      onCerrar();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo cambiar la contraseña");
    } finally {
      setEnviando(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-brand-night/40 px-4" onClick={onCerrar}>
      <form
        onSubmit={enviar}
        className="flex w-full max-w-md flex-col gap-4 rounded-xl border border-line bg-surface p-5"
        onClick={(ev) => ev.stopPropagation()}
      >
        <h3 className="text-lg font-semibold text-ink">Cambiar contraseña</h3>
        <label className="flex flex-col gap-1">
          <span className="text-xs leading-none text-muted">Contraseña actual</span>
          <input
            type="password"
            autoFocus
            autoComplete="current-password"
            value={actual}
            onChange={(e) => setActual(e.target.value)}
            className={INPUT}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs leading-none text-muted">Contraseña nueva (mínimo 8 caracteres)</span>
          <input
            type="password"
            autoComplete="new-password"
            value={nueva}
            onChange={(e) => setNueva(e.target.value)}
            className={INPUT}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs leading-none text-muted">Confirmar contraseña nueva</span>
          <input
            type="password"
            autoComplete="new-password"
            value={confirmar}
            onChange={(e) => setConfirmar(e.target.value)}
            className={INPUT}
          />
        </label>
        {error ? <p className="text-xs text-danger-fg">{error}</p> : null}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onCerrar}
            className="min-h-10 cursor-pointer rounded-md border border-line-strong px-3 py-1.5 text-xs font-medium text-soft transition hover:bg-surface-2"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={enviando || !actual || !nueva || !confirmar}
            className="inline-flex min-h-10 cursor-pointer items-center justify-center rounded-md bg-ok px-3 py-1.5 text-xs font-semibold text-ok-on transition hover:bg-ok-hover disabled:opacity-50"
          >
            {enviando ? "Guardando…" : "Cambiar contraseña"}
          </button>
        </div>
      </form>
    </div>
  );
}
