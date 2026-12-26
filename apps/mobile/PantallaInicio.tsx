// Tab de Inicio -- lo primero que se ve despues del login (ver
// PantallaEntrada.tsx). Pantalla informativa para la seccion en sesion:
//   - barra con saludo, fecha y conexion con el backend;
//   - ficha en degradado (colores del logo, MARCA en vidrio.tsx) con la
//     seccion, su sede, Salir y las cifras: despachos y remisiones de hoy y
//     facturas de SysCafe por despachar;
//   - boton "Registrar despacho" (va directo a la camara);
//   - lista de las facturas por despachar mas antiguas (toca -> Buscar);
//   - consejo del dia, soporte y version instalada.
// Sin animaciones: los celulares de bodega son de gama baja.
//
// Algunas piezas (Presionable, useEntrada, saludo, SOPORTE...) las reusan
// PantallaEntrada.tsx y PantallaLogin.tsx.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  Alert,
  Animated,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useIsFocused, useNavigation } from '@react-navigation/native';
import { LinearGradient } from 'expo-linear-gradient';
import * as Updates from 'expo-updates';

import { API_BASE_URL, fetchResumenHoy, listarPendientesSyscafe, type PendienteSyscafe } from './api';
import { TIPOS_REMISION } from './SelectorTipoNumero';
import { lugarSesion, tieneAcceso, useSesion } from './SesionContext';
import {
  FUENTE_BODY,
  FUENTE_BODY_BOLD,
  FUENTE_BODY_SEMI,
  FUENTE_DISPLAY,
  NEUTRAL_400,
  TEXTO_PRIMARIO,
} from './tema';
import { DEGRADADO_ACENTO, MARCA, vibrar } from './vidrio';

// Sin numero de version a proposito: "version" de app.json entra en el
// fingerprint (runtimeVersion policy), cambiarlo haria que la actualizacion
// deje de llegar a los .apk instalados. La fecha de la actualizacion OTA
// (textoActualizacion) cambia sola en cada publicacion y es lo que sirve
// para soporte.

const DIAS = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];
const MESES = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

export function saludo(hora: number): { texto: string; icono: keyof typeof Ionicons.glyphMap } {
  if (hora < 12) return { texto: 'Buenos días', icono: 'sunny-outline' };
  if (hora < 19) return { texto: 'Buenas tardes', icono: 'partly-sunny-outline' };
  return { texto: 'Buenas noches', icono: 'moon-outline' };
}

const dosDigitos = (n: number) => String(n).padStart(2, '0');

type EstadoConexion = 'verificando' | 'conectado' | 'sin_conexion';

// Que actualizacion OTA esta corriendo -- en Expo Go / desarrollo no hay.
function textoActualizacion(): string {
  if (__DEV__) return 'Modo desarrollo';
  if (Updates.isEmbeddedLaunch || !Updates.createdAt) return 'Versión instalada';
  const f = Updates.createdAt;
  return `Actualizada el ${f.getDate()} ${MESES[f.getMonth()].slice(0, 3)} · ${dosDigitos(f.getHours())}:${dosDigitos(f.getMinutes())}`;
}

// Superficies del cuerpo (sobre azul noche): un azul apenas mas claro que el
// fondo y un borde claro muy suave que marca el canto.
const SUPERFICIE = '#0f2350';
const BORDE_SUPERFICIE = 'rgba(255,255,255,0.08)';
// Vidrio oscuro encima del degradado del encabezado (pastillas).
const VIDRIO_ENCABEZADO = 'rgba(8,22,51,0.35)';

// Consejos que rotan en el carrusel de Inicio (ver CarruselConsejos). Para
// agregar o cambiar consejos, editar esta lista: llega por EAS Update sin
// tocar el backend.
type AreaConsejo = 'despachos' | 'general';

// Etiqueta de area de cada consejo -- mismos iconos que las tabs del menu
// de abajo (ver Navegacion.tsx), para que se asocie de un vistazo.
const AREAS_CONSEJO: Record<AreaConsejo, { texto: string; icono: keyof typeof Ionicons.glyphMap; color: string }> = {
  despachos: { texto: 'Despachos', icono: 'cube-outline', color: '#60a5fa' },
  general: { texto: 'General', icono: 'information-circle-outline', color: '#fbbf24' },
};

// Ordenados alternando areas, asi el carrusel no muestra varios seguidos de
// lo mismo.
const CONSEJOS: { area: AreaConsejo; icono: keyof typeof Ionicons.glyphMap; texto: string }[] = [
  { area: 'despachos', icono: 'camera-outline', texto: 'Toma la foto de la factura con buena luz y sin sombras: la lectura automática es más precisa.' },
  { area: 'general', icono: 'cloud-offline-outline', texto: 'Si ves «Sin conexión al servidor», espera a tener señal antes de enviar.' },
  { area: 'despachos', icono: 'scan-outline', texto: 'Antes de confirmar, revisa que el número de factura detectado coincida con el del papel.' },
  { area: 'general', icono: 'log-out-outline', texto: 'Cierra sesión al terminar tu turno para que nadie trabaje con tu usuario.' },
  { area: 'despachos', icono: 'create-outline', texto: 'Si la lectura automática se equivocó en un producto, corrige el nombre antes de confirmar.' },
  { area: 'general', icono: 'rainy-outline', texto: 'Si va a llover, cubre la carga antes de que el vehículo salga de la bodega.' },
  { area: 'despachos', icono: 'layers-outline', texto: 'Si la entrega es parcial, registra solo lo que sale hoy: lo pendiente queda abierto para la próxima.' },
  { area: 'despachos', icono: 'search-outline', texto: 'Si no tienes la foto a mano, puedes buscar la factura por su número para actualizarla.' },
  { area: 'general', icono: 'wifi-outline', texto: 'Mira la pastilla de conexión arriba: si dice «Conectado», puedes enviar sin problema.' },
  { area: 'despachos', icono: 'document-text-outline', texto: 'Las remisiones (RM2, RM3 y RSF) se fotografían en la pestaña Remisiones, no en Despachos.' },
  { area: 'general', icono: 'key-outline', texto: 'El PIN es de tu sección: no lo compartas con personas de otras áreas.' },
  { area: 'despachos', icono: 'eye-outline', texto: 'Si la foto sale borrosa, repítela: una foto nítida evita que el documento quede en revisión.' },
  { area: 'general', icono: 'battery-charging-outline', texto: 'Empieza el turno con el celular cargado: la cámara y la conexión gastan batería.' },
  { area: 'despachos', icono: 'scan-circle-outline', texto: 'Fotografía el documento completo, con los cuatro bordes a la vista y sin dedos encima.' },
  { area: 'despachos', icono: 'repeat-outline', texto: 'Un documento se puede entregar en varias visitas: cada vez vuelve a fotografiarlo y registra lo que sale.' },
  { area: 'despachos', icono: 'copy-outline', texto: 'Si un documento ya se entregó completo, la app te avisará que está duplicado: no hace falta registrarlo otra vez.' },
  { area: 'general', icono: 'apps-outline', texto: 'Desde Inicio, toca «Registrar despacho» para ir directo a la cámara.' },
];

// Contacto de soporte -- boton de WhatsApp (link wa.me: abre la app si esta
// instalada, si no el navegador). Numero en formato internacional sin "+"
// ni espacios, como lo pide wa.me.
export const SOPORTE = {
  nombre: 'Neider',
  telefonoVisible: '333 253 2220',
  telefonoInternacional: '573332532220',
};

export async function abrirEnlace(url: string, queFallo: string) {
  try {
    await Linking.openURL(url);
  } catch {
    Alert.alert('No se pudo abrir', `No se pudo abrir ${queFallo}. Escribe a ${SOPORTE.nombre} al ${SOPORTE.telefonoVisible}.`);
  }
}

// Indice del consejo con el que arranca el carrusel -- cambia cada dia, asi
// no siempre se ve primero el mismo.
function indiceDelDia(fecha: Date): number {
  const inicioAnio = new Date(fecha.getFullYear(), 0, 0);
  const diaDelAnio = Math.floor((fecha.getTime() - inicioAnio.getTime()) / 86400000);
  return diaDelAnio % CONSEJOS.length;
}

const SEGUNDOS_POR_CONSEJO = 7;

// Preferencias de accesibilidad del sistema: "reducir movimiento" y lector de
// pantalla (TalkBack). Se escuchan los cambios para no pedir reiniciar la app.
function usePreferenciaAccesibilidad(
  consultar: () => Promise<boolean>,
  evento: 'reduceMotionChanged' | 'screenReaderChanged'
): boolean {
  const [activa, setActiva] = useState(false);
  useEffect(() => {
    let vigente = true;
    consultar()
      .then((v) => vigente && setActiva(v))
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener(evento, setActiva);
    return () => {
      vigente = false;
      sub.remove();
    };
  }, [consultar, evento]);
  return activa;
}

export const useReducirMovimiento = () =>
  usePreferenciaAccesibilidad(AccessibilityInfo.isReduceMotionEnabled, 'reduceMotionChanged');

// Valores de entrada de las secciones. Ya no se animan (los celulares de
// bodega son de gama baja): arrancan en 1, visibles de una. Se mantiene la
// firma para quien lo usa (PantallaEntrada, PantallaLogin).
export function useEntrada(cantidad: number, _reducirMovimiento?: boolean): Animated.Value[] {
  return useRef(Array.from({ length: cantidad }, () => new Animated.Value(1))).current;
}

export const estiloEntrada = (v: Animated.Value) => ({
  opacity: v,
  transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [24, 0] }) }],
});

// Tarjeta tocable (la usan tambien otras pantallas).
export function Presionable({
  estilo,
  estiloContenedor,
  children,
  ...props
}: Omit<PressableProps, 'style' | 'children'> & {
  estilo?: StyleProp<ViewStyle>;
  // Estilo del area tocable en si (ej. flex: 1 para repartir el ancho en una
  // fila) -- `estilo` va en la vista animada de adentro.
  estiloContenedor?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  // Sin resorte (gama baja): al presionar solo baja un poco la opacidad.
  return (
    <Pressable {...props} style={estiloContenedor}>
      {({ pressed }) => <View style={[estilo, pressed && { opacity: 0.75 }]}>{children}</View>}
    </Pressable>
  );
}

// Pastilla de estado de conexion (tocar re-verifica). Sin animaciones: punto
// de color fijo, o un icono de sincronizar mientras verifica.
function PastillaConexion({ conexion, onReintentar }: { conexion: EstadoConexion; onReintentar: () => void }) {
  const info = INFO_CONEXION[conexion];
  return (
    <Pressable
      onPress={onReintentar}
      hitSlop={10}
      accessibilityRole="button"
      accessibilityLabel={info.texto}
      accessibilityHint="Toca para volver a verificar la conexión"
      accessibilityLiveRegion="polite"
      style={({ pressed }) => [estilos.pastilla, { borderColor: info.borde }, pressed && estilos.presionado]}
    >
      {conexion === 'verificando' ? (
        <Ionicons name="sync-outline" size={13} color={info.color} />
      ) : (
        <View style={[estilos.punto, { backgroundColor: info.color }]} />
      )}
      <Text style={[estilos.pastillaTexto, { color: info.color }]}>{info.corto}</Text>
    </Pressable>
  );
}

const INFO_CONEXION: Record<EstadoConexion, { texto: string; corto: string; color: string; borde: string }> = {
  verificando: { texto: 'Verificando conexión…', corto: 'Verificando…', color: NEUTRAL_400, borde: 'rgba(154,163,181,0.35)' },
  conectado: { texto: 'Conectado al servidor', corto: 'Conectado', color: '#34d399', borde: 'rgba(52,211,153,0.4)' },
  sin_conexion: { texto: 'Sin conexión al servidor', corto: 'Sin conexión · Reintentar', color: '#f87171', borde: 'rgba(248,113,113,0.45)' },
};

// Consejo del dia: cambia solo cada SEGUNDOS_POR_CONSEJO (sin animacion, los
// celulares son de gama baja) y tocar adelanta uno. Se pausa cuando Inicio no
// esta en pantalla; con lector de pantalla no avanza solo (el texto cambiaria
// mientras se esta leyendo): se adelanta tocando.
function ConsejoDelDia() {
  const enPantalla = useIsFocused();
  const lectorPantalla = usePreferenciaAccesibilidad(AccessibilityInfo.isScreenReaderEnabled, 'screenReaderChanged');
  const [indice, setIndice] = useState(() => indiceDelDia(new Date()));
  const avanzar = useCallback(() => setIndice((i) => (i + 1) % CONSEJOS.length), []);

  useEffect(() => {
    if (!enPantalla || lectorPantalla) return;
    const id = setTimeout(avanzar, SEGUNDOS_POR_CONSEJO * 1000);
    return () => clearTimeout(id);
  }, [indice, enPantalla, lectorPantalla, avanzar]);

  const consejo = CONSEJOS[indice];
  const area = AREAS_CONSEJO[consejo.area];
  return (
    <Pressable
      onPress={avanzar}
      accessibilityRole="button"
      accessibilityLabel={`Consejo ${indice + 1} de ${CONSEJOS.length}: ${consejo.texto}`}
      accessibilityHint="Toca para ver el siguiente consejo"
      style={({ pressed }) => [estilos.tarjeta, estilos.consejo, pressed && estilos.presionado]}
    >
      <View style={[estilos.consejoIcono, { backgroundColor: `${area.color}1f` }]}>
        <Ionicons name={consejo.icono} size={18} color={area.color} />
      </View>
      <Text style={estilos.consejoTexto}>{consejo.texto}</Text>
    </Pressable>
  );
}

type Resumen = { despachos: number; remisiones: number };

// Lo registrado hoy por la seccion en su sede y las facturas de SysCafe por
// despachar. Se recarga cada vez que se vuelve a Inicio; lo que falle queda
// en null (se muestra "--") sin tapar lo demas.
function useDatosInicio() {
  const { sesion } = useSesion();
  const [resumen, setResumen] = useState<Resumen | null>(null);
  const [pendientes, setPendientes] = useState<PendienteSyscafe[] | null>(null);
  const [actualizado, setActualizado] = useState<Date | null>(null);

  const cargar = useCallback(() => {
    let vigente = true;
    if (sesion.tipo === 'bodega') {
      fetchResumenHoy(sesion.empleado.id, sesion.sede.id)
        .then((r) => vigente && setResumen(r))
        .catch(() => vigente && setResumen(null));
    }
    listarPendientesSyscafe(undefined, LIMITE_PENDIENTES)
      .then((lista) => {
        if (!vigente) return;
        // Las remisiones se despachan en su propia pestana; aqui solo facturas.
        setPendientes(lista.filter((p) => !TIPOS_REMISION.includes(p.tipo)));
        setActualizado(new Date());
      })
      .catch(() => vigente && setPendientes(null));
    return () => {
      vigente = false;
    };
  }, [sesion]);

  useFocusEffect(cargar);
  return { resumen, pendientes, actualizado, recargar: cargar };
}

// "hace 5 min", "hace 2 h", "ayer", "hace 3 días".
function haceCuanto(iso: string, ahora: Date): string {
  const min = Math.max(0, Math.round((ahora.getTime() - new Date(iso).getTime()) / 60000));
  if (min < 1) return 'ahora';
  if (min < 60) return `hace ${min} min`;
  const horas = Math.round(min / 60);
  if (horas < 24) return `hace ${horas} h`;
  const dias = Math.round(horas / 24);
  return dias === 1 ? 'ayer' : `hace ${dias} días`;
}

const MAX_PENDIENTES_INICIO = 4;
// Tope del backend: con esta cantidad la cifra se muestra como "100+".
const LIMITE_PENDIENTES = 100;
const cuentaPendientes = (n: number) => (n >= LIMITE_PENDIENTES ? `${LIMITE_PENDIENTES}+` : String(n));
const unidades = (n: number) => `${n.toLocaleString('es-CO')} und`;

// Una cifra del dia: numero grande, etiqueta debajo.
function Cifra({ numero, etiqueta, icono, destacada }: { numero: number | string | null; etiqueta: string; icono: keyof typeof Ionicons.glyphMap; destacada?: boolean }) {
  return (
    <View style={[estilos.cifra, destacada && estilos.cifraDestacada]} accessible accessibilityLabel={`${etiqueta}: ${numero ?? 'sin dato'}`}>
      <Ionicons name={icono} size={16} color={destacada ? MARCA.tinta : MARCA.oro} />
      <Text style={[estilos.cifraNumero, destacada && estilos.textoTinta]}>{numero ?? '–'}</Text>
      <Text style={[estilos.cifraEtiqueta, destacada && estilos.cifraEtiquetaTinta]} numberOfLines={2}>
        {etiqueta}
      </Text>
    </View>
  );
}

export default function PantallaInicio() {
  const insets = useSafeAreaInsets();
  const navegacion = useNavigation<any>();
  const [ahora, setAhora] = useState(() => new Date());
  const [conexion, setConexion] = useState<EstadoConexion>('verificando');
  const { sesion, cerrarSesion } = useSesion();
  const lugar = lugarSesion(sesion);
  const { resumen, pendientes, actualizado } = useDatosInicio();
  const conRemisiones = tieneAcceso(sesion, 'Remisiones');

  // El celular lo comparte la seccion: al terminar se cierra la sesion para
  // que la siguiente entre con su PIN. Se confirma para que un toque sin
  // querer no saque a nadie a mitad del turno.
  const confirmarCierre = () => {
    vibrar.seleccion();
    Alert.alert('Cerrar sesión', `¿Cerrar la sesión de ${sesion.empleado.nombre}?`, [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Cerrar sesión', style: 'destructive', onPress: cerrarSesion },
    ]);
  };

  // Se refresca cada minuto: saludo, fecha y los "hace X min".
  useEffect(() => {
    const id = setInterval(() => setAhora(new Date()), 60000);
    return () => clearInterval(id);
  }, []);

  const verificarConexion = useCallback(async () => {
    setConexion('verificando');
    const controlador = new AbortController();
    const limite = setTimeout(() => controlador.abort(), 8000);
    try {
      const res = await fetch(`${API_BASE_URL}/health`, { signal: controlador.signal });
      setConexion(res.ok ? 'conectado' : 'sin_conexion');
    } catch {
      setConexion('sin_conexion');
    } finally {
      clearTimeout(limite);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      verificarConexion();
    }, [verificarConexion])
  );

  const { texto: textoSaludo, icono: iconoSaludo } = saludo(ahora.getHours());
  const fecha = `${DIAS[ahora.getDay()]} ${ahora.getDate()} de ${MESES[ahora.getMonth()]}`;
  const unidadesPendientes = pendientes?.reduce((suma, p) => suma + p.total_pendiente, 0) ?? null;
  // Las mas antiguas primero: son las que llevan mas tiempo esperando.
  const pendientesVisibles = pendientes
    ? [...pendientes].sort((a, b) => a.capturado_at.localeCompare(b.capturado_at)).slice(0, MAX_PENDIENTES_INICIO)
    : [];

  const irCaptura = () => {
    vibrar.seleccion();
    navegacion.navigate('Despachos', { screen: 'Captura' });
  };
  const irPendientes = () => {
    vibrar.seleccion();
    navegacion.navigate('Despachos', { screen: 'Buscar' });
  };

  const abrirWhatsapp = () =>
    abrirEnlace(
      `https://wa.me/${SOPORTE.telefonoInternacional}?text=${encodeURIComponent(`Hola ${SOPORTE.nombre}, necesito ayuda con la app de despachos.`)}`,
      'WhatsApp'
    );

  return (
    <View style={estilos.contenedor}>
      {/* Franja fija bajo la barra de estado: lo que se desplaza no queda
          debajo de la hora y los iconos. */}
      <View style={[estilos.franjaEstado, { height: insets.top }]} />
      <ScrollView contentContainerStyle={[estilos.scroll, { paddingTop: insets.top + 10 }]} showsVerticalScrollIndicator={false}>
        {/* Barra de estado de la app: fecha y conexion. */}
        <View style={estilos.barraSuperior}>
          <View style={estilos.filaSaludo} accessibilityLabel={`${textoSaludo}. ${fecha}`}>
            <Ionicons name={iconoSaludo} size={17} color={MARCA.oro} />
            <Text style={estilos.saludo} numberOfLines={1}>
              {textoSaludo} · <Text style={estilos.fecha}>{fecha}</Text>
            </Text>
          </View>
          <PastillaConexion conexion={conexion} onReintentar={verificarConexion} />
        </View>

        {/* Ficha de la sesion: seccion, sede y salir. */}
        <LinearGradient colors={[MARCA.cielo, MARCA.azul]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={estilos.ficha}>
          <View style={estilos.fichaFila}>
            <View style={{ flex: 1, gap: 8 }}>
              <Text style={estilos.nombreSesion} numberOfLines={2} accessibilityRole="header">
                {sesion.empleado.nombre}
              </Text>
              <View style={estilos.chipLugar}>
                <Ionicons name={lugar.icono} size={14} color={MARCA.oro} />
                <Text style={estilos.chipLugarTexto} numberOfLines={1}>
                  {lugar.texto}
                </Text>
              </View>
            </View>
            <Pressable
              onPress={confirmarCierre}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel={`Cerrar la sesión de ${sesion.empleado.nombre}`}
              style={({ pressed }) => [estilos.botonSalir, pressed && estilos.presionado]}
            >
              <Ionicons name="log-out-outline" size={18} color="#fecaca" />
              <Text style={estilos.botonSalirTexto}>Salir</Text>
            </Pressable>
          </View>

          {/* Cifras: lo hecho hoy y lo que falta. */}
          <View style={estilos.cifras}>
            <Cifra numero={resumen?.despachos ?? null} etiqueta="Despachos hoy" icono="cube-outline" />
            {conRemisiones ? <Cifra numero={resumen?.remisiones ?? null} etiqueta="Remisiones hoy" icono="document-text-outline" /> : null}
            <Cifra numero={pendientes ? cuentaPendientes(pendientes.length) : null} etiqueta="Facturas por despachar" icono="time-outline" destacada />
          </View>
        </LinearGradient>

        {conexion === 'sin_conexion' ? (
          <Pressable
            onPress={verificarConexion}
            accessibilityRole="button"
            accessibilityLabel="No hay conexión con el servidor. Espera a tener señal antes de enviar."
            accessibilityHint="Toca para volver a verificar la conexión"
            style={({ pressed }) => [estilos.avisoSinConexion, pressed && estilos.presionado]}
          >
            <Ionicons name="cloud-offline-outline" size={20} color="#f87171" />
            <Text style={estilos.avisoSinConexionTexto}>No hay conexión con el servidor. Espera a tener señal antes de enviar.</Text>
            <Ionicons name="refresh" size={18} color="#f87171" />
          </Pressable>
        ) : null}

        <Pressable
          onPress={irCaptura}
          accessibilityRole="button"
          accessibilityLabel="Registrar despacho. Toma la foto de la guía o factura"
          style={({ pressed }) => [estilos.botonPrincipal, pressed && estilos.presionado]}
        >
          <LinearGradient colors={DEGRADADO_ACENTO} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
          <Ionicons name="camera" size={24} color={MARCA.tinta} />
          <Text style={estilos.botonPrincipalTexto}>Registrar despacho</Text>
        </Pressable>

        {/* Facturas de SysCafe que esperan despacho. */}
        <View style={estilos.seccion}>
          <View style={estilos.seccionCabecera}>
            <View style={{ flex: 1 }}>
              <Text style={estilos.seccionTitulo} accessibilityRole="header">
                Por despachar
              </Text>
              <Text style={estilos.seccionSub}>
                {pendientes === null
                  ? 'No se pudo cargar la lista'
                  : pendientes.length === 0
                    ? 'Nada pendiente de SysCafé'
                    : `${cuentaPendientes(pendientes.length)} ${pendientes.length === 1 ? 'factura' : 'facturas'} · ${unidades(unidadesPendientes ?? 0)}${pendientes.length >= LIMITE_PENDIENTES ? '+' : ''} pendientes`}
                {actualizado ? ` · ${haceCuanto(actualizado.toISOString(), ahora) === 'ahora' ? 'al día' : `revisado ${haceCuanto(actualizado.toISOString(), ahora)}`}` : ''}
              </Text>
            </View>
            {pendientes && pendientes.length > 0 ? (
              <Pressable onPress={irPendientes} hitSlop={8} accessibilityRole="button" style={({ pressed }) => [estilos.verTodas, pressed && estilos.presionado]}>
                <Text style={estilos.verTodasTexto}>Ver todas</Text>
                <Ionicons name="chevron-forward" size={16} color={MARCA.oro} />
              </Pressable>
            ) : null}
          </View>

          {pendientesVisibles.length > 0 ? (
            <View style={[estilos.tarjeta, estilos.lista]}>
              {pendientesVisibles.map((p, i) => (
                <Pressable
                  key={p.id}
                  onPress={irPendientes}
                  accessibilityRole="button"
                  accessibilityLabel={`${p.tipo} ${p.indicativo_numero}, ${unidades(p.total_pendiente)} pendientes, ${haceCuanto(p.capturado_at, ahora)}`}
                  style={({ pressed }) => [estilos.filaPendiente, i > 0 && estilos.filaSeparada, pressed && estilos.presionado]}
                >
                  <View style={estilos.chipTipo}>
                    <Text style={estilos.chipTipoTexto}>{p.tipo}</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={estilos.pendienteNumero} numberOfLines={1}>
                      {p.indicativo_numero}
                    </Text>
                    <Text style={estilos.pendienteDetalle} numberOfLines={1}>
                      {p.primer_item ?? 'Sin productos'}
                      {p.n_items > 1 ? ` y ${p.n_items - 1} más` : ''}
                    </Text>
                  </View>
                  <View style={estilos.pendienteLado}>
                    <Text style={estilos.pendienteUnidades}>{unidades(p.total_pendiente)}</Text>
                    <Text style={estilos.pendienteHace}>{haceCuanto(p.capturado_at, ahora)}</Text>
                  </View>
                </Pressable>
              ))}
            </View>
          ) : pendientes !== null ? (
            <View style={[estilos.tarjeta, estilos.vacio]}>
              <Ionicons name="checkmark-done-outline" size={22} color="#34d399" />
              <Text style={estilos.vacioTexto}>Todo al día: no hay facturas de SysCafé esperando despacho.</Text>
            </View>
          ) : null}
        </View>

        <ConsejoDelDia />

        <Pressable
          onPress={abrirWhatsapp}
          accessibilityRole="button"
          accessibilityLabel="¿Algo no funciona? Escríbele a soporte por WhatsApp"
          style={({ pressed }) => [estilos.tarjeta, estilos.soporte, pressed && estilos.presionado]}
        >
          <Ionicons name="logo-whatsapp" size={22} color="#25d366" />
          <View style={{ flex: 1 }}>
            <Text style={estilos.soporteTitulo}>¿Algo no funciona?</Text>
            <Text style={estilos.soporteTexto}>
              Escríbele a {SOPORTE.nombre} · {SOPORTE.telefonoVisible}
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={18} color={NEUTRAL_400} />
        </Pressable>

        <Text style={estilos.version}>{textoActualizacion()}</Text>
      </ScrollView>
    </View>
  );
}

const estilos = StyleSheet.create({
  contenedor: { flex: 1, backgroundColor: MARCA.noche },
  scroll: { flexGrow: 1, paddingHorizontal: 16, paddingBottom: 24, gap: 14 },
  presionado: { opacity: 0.75 },
  franjaEstado: { position: 'absolute', top: 0, left: 0, right: 0, zIndex: 1, backgroundColor: MARCA.noche },

  barraSuperior: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingHorizontal: 2 },
  filaSaludo: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 7 },
  saludo: { flexShrink: 1, color: TEXTO_PRIMARIO, fontSize: 14.5, fontFamily: FUENTE_BODY_BOLD },
  fecha: { color: 'rgba(245,243,239,0.72)', fontFamily: FUENTE_BODY_SEMI },
  pastilla: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
    backgroundColor: SUPERFICIE,
  },
  pastillaTexto: { fontSize: 13, fontFamily: FUENTE_BODY_SEMI },
  punto: { width: 8, height: 8, borderRadius: 4 },

  ficha: { borderRadius: 24, padding: 16, gap: 16 },
  fichaFila: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  nombreSesion: { color: TEXTO_PRIMARIO, fontSize: 26, fontFamily: FUENTE_DISPLAY, lineHeight: 31 },
  chipLugar: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: VIDRIO_ENCABEZADO,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  chipLugarTexto: { flexShrink: 1, color: TEXTO_PRIMARIO, fontSize: 13.5, fontFamily: FUENTE_BODY_SEMI },
  botonSalir: {
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    borderRadius: 999,
    backgroundColor: VIDRIO_ENCABEZADO,
    borderWidth: 1,
    borderColor: 'rgba(252,165,165,0.45)',
  },
  botonSalirTexto: { color: '#fecaca', fontSize: 14, fontFamily: FUENTE_BODY_SEMI },

  cifras: { flexDirection: 'row', gap: 8 },
  cifra: {
    flex: 1,
    gap: 2,
    padding: 12,
    borderRadius: 16,
    backgroundColor: VIDRIO_ENCABEZADO,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  cifraDestacada: { backgroundColor: MARCA.oro, borderColor: MARCA.oro },
  cifraNumero: { color: TEXTO_PRIMARIO, fontSize: 28, fontFamily: FUENTE_DISPLAY, lineHeight: 33, marginTop: 4, fontVariant: ['tabular-nums'] },
  cifraEtiqueta: { color: 'rgba(245,243,239,0.8)', fontSize: 12.5, fontFamily: FUENTE_BODY_SEMI, lineHeight: 16 },
  cifraEtiquetaTinta: { color: 'rgba(11,29,69,0.8)' },
  textoTinta: { color: MARCA.tinta },

  botonPrincipal: {
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    borderRadius: 18,
    overflow: 'hidden',
  },
  botonPrincipalTexto: { color: MARCA.tinta, fontSize: 18, fontFamily: FUENTE_DISPLAY },

  seccion: { gap: 10, marginTop: 4 },
  seccionCabecera: { flexDirection: 'row', alignItems: 'flex-end', gap: 12, paddingHorizontal: 2 },
  seccionTitulo: { color: TEXTO_PRIMARIO, fontSize: 19, fontFamily: FUENTE_DISPLAY },
  seccionSub: { color: NEUTRAL_400, fontSize: 13, fontFamily: FUENTE_BODY, marginTop: 2 },
  verTodas: { flexDirection: 'row', alignItems: 'center', gap: 2, minHeight: 36 },
  verTodasTexto: { color: MARCA.oro, fontSize: 14, fontFamily: FUENTE_BODY_SEMI },

  tarjeta: {
    borderRadius: 20,
    backgroundColor: SUPERFICIE,
    borderWidth: 1,
    borderColor: BORDE_SUPERFICIE,
  },
  lista: { paddingHorizontal: 14 },
  filaPendiente: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  filaSeparada: { borderTopWidth: 1, borderTopColor: BORDE_SUPERFICIE },
  chipTipo: {
    minWidth: 48,
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: 10,
    backgroundColor: 'rgba(96,165,250,0.14)',
  },
  chipTipoTexto: { color: '#93c5fd', fontSize: 13, fontFamily: FUENTE_BODY_BOLD },
  pendienteNumero: { color: TEXTO_PRIMARIO, fontSize: 16, fontFamily: FUENTE_BODY_BOLD, fontVariant: ['tabular-nums'] },
  pendienteDetalle: { color: NEUTRAL_400, fontSize: 13, fontFamily: FUENTE_BODY },
  pendienteLado: { alignItems: 'flex-end', gap: 2 },
  pendienteUnidades: { color: MARCA.oro, fontSize: 14.5, fontFamily: FUENTE_BODY_BOLD, fontVariant: ['tabular-nums'] },
  pendienteHace: { color: NEUTRAL_400, fontSize: 12, fontFamily: FUENTE_BODY },
  vacio: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14 },
  vacioTexto: { flex: 1, color: TEXTO_PRIMARIO, fontSize: 14, fontFamily: FUENTE_BODY },

  avisoSinConexion: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 14,
    borderRadius: 18,
    backgroundColor: 'rgba(248,113,113,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(248,113,113,0.4)',
  },
  avisoSinConexionTexto: { flex: 1, color: '#fca5a5', fontSize: 14, fontFamily: FUENTE_BODY },

  consejo: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, minHeight: 76 },
  consejoIcono: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  consejoTexto: { flex: 1, color: TEXTO_PRIMARIO, fontSize: 14, fontFamily: FUENTE_BODY, lineHeight: 20 },

  soporte: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  soporteTitulo: { color: TEXTO_PRIMARIO, fontSize: 15, fontFamily: FUENTE_BODY_SEMI },
  soporteTexto: { color: NEUTRAL_400, fontSize: 13, fontFamily: FUENTE_BODY },

  version: { color: NEUTRAL_400, fontSize: 12.5, fontFamily: FUENTE_BODY, textAlign: 'center' },
});
