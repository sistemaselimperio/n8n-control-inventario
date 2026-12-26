// Tab de Inicio -- lo primero que se ve despues del login (ver
// PantallaEntrada.tsx). Con los colores del logo de la empresa (MARCA en
// vidrio.tsx), pero con un diseño propio, distinto del login:
//   - Encabezado en degradado cielo -> azul con esquinas redondeadas: saludo
//     y fecha, conexion con el backend, la seccion en sesion (titulo), su
//     sede y el boton Salir.
//     Fondo con lineas diagonales quietas (ver FondoEncabezado) -- antes se
//     desplazaban y tenian un destello de luz; se quito la animacion.
//   - Debajo, sobre azul noche: la accion principal "Registrar despacho"
//     (losa dorada montada sobre el borde del encabezado, lleva a la camara)
//     y Remisiones, cada una con lo registrado hoy; consejo del dia, soporte
//     y version instalada.
//
// Algunas piezas (Presionable, useEntrada, saludo, SOPORTE...) las reusan
// PantallaEntrada.tsx y PantallaLogin.tsx.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  Alert,
  Animated,
  Easing,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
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

import { API_BASE_URL, fetchResumenHoy } from './api';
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

const SEPARACION_LINEAS = 28;

// Fondo del encabezado: lineas diagonales finas, como surcos de un campo.
// Son quietas -- la animacion que tenian (desplazamiento + destello) se quito
// para no dibujar en bucle mientras Inicio esta abierto.
function FondoEncabezado() {
  const { width } = useWindowDimensions();
  const cantidadLineas = Math.ceil((width * 2.4) / SEPARACION_LINEAS);

  return (
    <View style={estilos.animacionEncabezado} pointerEvents="none">
      <View style={[estilos.lineas, { width: width * 2.4, left: -width * 0.7, transform: [{ rotate: '-28deg' }] }]}>
        {Array.from({ length: cantidadLineas }, (_, i) => (
          <View key={i} style={estilos.linea} />
        ))}
      </View>
    </View>
  );
}

// Valor que sube de 0 a 1 y vuelve a empezar -- para los latidos (anillo que
// se expande y se desvanece).
function useLatido(duracion: number, activo: boolean): Animated.Value {
  const valor = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    if (!activo) {
      valor.setValue(0);
      return;
    }
    const bucle = Animated.loop(
      Animated.timing(valor, { toValue: 1, duration: duracion, easing: Easing.out(Easing.quad), useNativeDriver: true })
    );
    bucle.start();
    return () => bucle.stop();
  }, [activo, duracion, valor]);
  return valor;
}

// Entrada escalonada de las secciones: cada una aparece subiendo un poco y
// con fundido, una detras de otra. Con "reducir movimiento" quedan visibles
// de una.
export function useEntrada(cantidad: number, reducirMovimiento: boolean): Animated.Value[] {
  const valores = useRef(Array.from({ length: cantidad }, () => new Animated.Value(0))).current;
  useEffect(() => {
    if (reducirMovimiento) {
      valores.forEach((v) => v.setValue(1));
      return;
    }
    Animated.stagger(
      90,
      valores.map((v) => Animated.spring(v, { toValue: 1, damping: 16, stiffness: 120, mass: 0.9, useNativeDriver: true }))
    ).start();
  }, [reducirMovimiento, valores]);
  return valores;
}

export const estiloEntrada = (v: Animated.Value) => ({
  opacity: v,
  transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [24, 0] }) }],
});

// Tarjeta tocable que se "hunde" un poco al presionar (resorte), en vez de
// solo bajar la opacidad.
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
  const escala = useRef(new Animated.Value(1)).current;
  const animar = (a: number) => Animated.spring(escala, { toValue: a, speed: 40, bounciness: 6, useNativeDriver: true }).start();
  return (
    <Pressable {...props} style={estiloContenedor} onPressIn={() => animar(0.97)} onPressOut={() => animar(1)}>
      <Animated.View style={[estilo, { transform: [{ scale: escala }] }]}>{children}</Animated.View>
    </Pressable>
  );
}

// Pastilla de estado de conexion (tocar re-verifica). Conectado: el punto
// verde late; verificando: el icono gira.
function PastillaConexion({
  conexion,
  onReintentar,
  animar,
}: {
  conexion: EstadoConexion;
  onReintentar: () => void;
  animar: boolean;
}) {
  const info = INFO_CONEXION[conexion];
  const latido = useLatido(1800, animar && conexion === 'conectado');
  const giro = useLatido(1000, animar && conexion === 'verificando');
  return (
    <Presionable
      onPress={onReintentar}
      hitSlop={10}
      accessibilityRole="button"
      accessibilityLabel={info.texto}
      accessibilityHint="Toca para volver a verificar la conexión"
      accessibilityLiveRegion="polite"
      estilo={[estilos.pastilla, { borderColor: info.borde }]}
    >
      {conexion === 'verificando' ? (
        <Animated.View
          style={{ transform: [{ rotate: giro.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] }) }] }}
        >
          <Ionicons name="sync-outline" size={13} color={info.color} />
        </Animated.View>
      ) : (
        <View style={estilos.puntoZona}>
          <Animated.View
            style={[
              estilos.punto,
              {
                backgroundColor: info.color,
                opacity: latido.interpolate({ inputRange: [0, 1], outputRange: [0.6, 0] }),
                transform: [{ scale: latido.interpolate({ inputRange: [0, 1], outputRange: [1, 2.6] }) }],
              },
            ]}
          />
          <View style={[estilos.punto, { backgroundColor: info.color }]} />
        </View>
      )}
      <Text style={[estilos.pastillaTexto, { color: info.color }]}>{info.corto}</Text>
    </Presionable>
  );
}

const INFO_CONEXION: Record<EstadoConexion, { texto: string; corto: string; color: string; borde: string }> = {
  verificando: { texto: 'Verificando conexión…', corto: 'Verificando…', color: NEUTRAL_400, borde: 'rgba(154,163,181,0.35)' },
  conectado: { texto: 'Conectado al servidor', corto: 'Conectado', color: '#34d399', borde: 'rgba(52,211,153,0.4)' },
  sin_conexion: { texto: 'Sin conexión al servidor', corto: 'Sin conexión · Reintentar', color: '#f87171', borde: 'rgba(248,113,113,0.45)' },
};

// Consejo del dia: rota solo cada SEGUNDOS_POR_CONSEJO (entra deslizandose
// con fundido) y tocar adelanta uno. Se pausa cuando Inicio no esta en
// pantalla (useIsFocused) para no trabajar de fondo. Con "reducir movimiento"
// cambia sin deslizar, y con lector de pantalla no avanza solo (el texto
// cambiaria mientras se esta leyendo): se adelanta tocando.
function CarruselConsejos({ reducirMovimiento }: { reducirMovimiento: boolean }) {
  const enPantalla = useIsFocused();
  const lectorPantalla = usePreferenciaAccesibilidad(AccessibilityInfo.isScreenReaderEnabled, 'screenReaderChanged');
  const [indice, setIndice] = useState(() => indiceDelDia(new Date()));
  // -1 = entrando desde la derecha, 0 = visible, 1 = saliendo a la izquierda.
  const transicion = useRef(new Animated.Value(0)).current;

  const avanzar = useCallback(() => {
    if (reducirMovimiento) {
      setIndice((i) => (i + 1) % CONSEJOS.length);
      return;
    }
    Animated.timing(transicion, { toValue: 1, duration: 200, easing: Easing.in(Easing.quad), useNativeDriver: true }).start(() => {
      setIndice((i) => (i + 1) % CONSEJOS.length);
      transicion.setValue(-1);
      Animated.spring(transicion, { toValue: 0, damping: 18, stiffness: 160, useNativeDriver: true }).start();
    });
  }, [transicion, reducirMovimiento]);

  // El reloj arranca de cero en cada consejo (tambien al tocar), asi uno
  // recien adelantado a mano se ve los segundos completos.
  useEffect(() => {
    if (!enPantalla || lectorPantalla) return;
    const id = setTimeout(avanzar, SEGUNDOS_POR_CONSEJO * 1000);
    return () => clearTimeout(id);
  }, [indice, enPantalla, lectorPantalla, avanzar]);

  const consejo = CONSEJOS[indice];
  const area = AREAS_CONSEJO[consejo.area];
  const estiloTransicion = {
    opacity: transicion.interpolate({ inputRange: [-1, 0, 1], outputRange: [0, 1, 0] }),
    transform: [{ translateX: transicion.interpolate({ inputRange: [-1, 0, 1], outputRange: [18, 0, -18] }) }],
  };

  return (
    <Presionable
      onPress={avanzar}
      accessibilityRole="button"
      accessibilityLabel={`Consejo ${indice + 1} de ${CONSEJOS.length}, ${area.texto}: ${consejo.texto}`}
      accessibilityHint="Toca para ver el siguiente consejo"
      estilo={[estilos.tarjeta, estilos.consejo]}
    >
      <Animated.View style={[estilos.consejoFila, estiloTransicion]}>
        <View style={[estilos.consejoIcono, { backgroundColor: `${area.color}1f` }]}>
          <Ionicons name={consejo.icono} size={20} color={area.color} />
        </View>
        <Text style={estilos.consejoTexto}>{consejo.texto}</Text>
      </Animated.View>
      <View style={estilos.consejoPie} importantForAccessibility="no-hide-descendants">
        <Text style={estilos.consejoPieTexto}>Toca para ver otro consejo</Text>
        <Text style={estilos.consejoPieTexto}>
          {indice + 1} de {CONSEJOS.length}
        </Text>
      </View>
    </Presionable>
  );
}

// Lo registrado hoy por la seccion en su sede. Se recarga cada vez que se
// vuelve a Inicio; si falla la red queda en null y las acciones no muestran
// cifra.
function useResumenHoy(): { despachos: number; remisiones: number } | null {
  const { sesion } = useSesion();
  const [resumen, setResumen] = useState<{ despachos: number; remisiones: number } | null>(null);
  useFocusEffect(
    useCallback(() => {
      if (sesion.tipo !== 'bodega') return;
      let vigente = true;
      fetchResumenHoy(sesion.empleado.id, sesion.sede.id)
        .then((r) => vigente && setResumen(r))
        .catch(() => vigente && setResumen(null));
      return () => {
        vigente = false;
      };
    }, [sesion])
  );
  return resumen;
}

const textoHoy = (n: number) => (n === 1 ? '1 hoy' : `${n} hoy`);

// Accion principal: losa dorada que lleva directo a la camara de Despachos.
// El disco de la camara tiene un anillo que late suave mientras hay conexion.
function AccionPrincipal({
  cantidadHoy,
  latir,
  onPress,
}: {
  cantidadHoy: number | null;
  latir: boolean;
  onPress: () => void;
}) {
  const latido = useLatido(2200, latir);
  return (
    <Presionable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`Registrar despacho. Toma la foto de la guía o factura${cantidadHoy !== null ? `. ${textoHoy(cantidadHoy)}` : ''}`}
      estilo={estilos.accionPrincipal}
    >
      <LinearGradient colors={DEGRADADO_ACENTO} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      <View style={estilos.discoCamara}>
        <Animated.View
          pointerEvents="none"
          style={[
            estilos.anilloCamara,
            {
              opacity: latido.interpolate({ inputRange: [0, 1], outputRange: [0.5, 0] }),
              transform: [{ scale: latido.interpolate({ inputRange: [0, 1], outputRange: [1, 1.55] }) }],
            },
          ]}
        />
        <Ionicons name="camera" size={28} color={MARCA.oro} />
      </View>
      <View style={estilos.accionPrincipalTextos}>
        <Text style={estilos.accionPrincipalTitulo}>Registrar despacho</Text>
        <Text style={estilos.accionPrincipalTexto}>Toma la foto de la guía o factura</Text>
      </View>
      <View style={estilos.accionPrincipalLado}>
        {cantidadHoy !== null ? <Text style={estilos.cuentaOscura}>{textoHoy(cantidadHoy)}</Text> : null}
        <Ionicons name="arrow-forward" size={22} color={MARCA.tinta} />
      </View>
    </Presionable>
  );
}

export default function PantallaInicio() {
  const insets = useSafeAreaInsets();
  const navegacion = useNavigation<any>();
  const enPantalla = useIsFocused();
  const reducirMovimiento = useReducirMovimiento();
  const animar = enPantalla && !reducirMovimiento;
  const [ahora, setAhora] = useState(() => new Date());
  const [conexion, setConexion] = useState<EstadoConexion>('verificando');
  const entrada = useEntrada(4, reducirMovimiento);
  const { sesion, cerrarSesion } = useSesion();
  const lugar = lugarSesion(sesion);
  const resumen = useResumenHoy();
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

  // Se refresca cada minuto -- para que el saludo y la fecha cambien solos si
  // la app queda abierta al pasar el mediodia o la medianoche.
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

  // Cada vez que se vuelve a Inicio se re-chequea (ej. el celular recupero
  // senal mientras estaba en otra tab).
  useFocusEffect(
    useCallback(() => {
      verificarConexion();
    }, [verificarConexion])
  );

  const { texto: textoSaludo, icono: iconoSaludo } = saludo(ahora.getHours());
  const fecha = `${DIAS[ahora.getDay()]} ${ahora.getDate()} de ${MESES[ahora.getMonth()]}`;

  const ir = (area: 'Despachos' | 'Remisiones') => {
    vibrar.seleccion();
    navegacion.navigate(area);
  };

  const abrirWhatsapp = () =>
    abrirEnlace(
      `https://wa.me/${SOPORTE.telefonoInternacional}?text=${encodeURIComponent(`Hola ${SOPORTE.nombre}, necesito ayuda con la app de despachos.`)}`,
      'WhatsApp'
    );

  return (
    <View style={estilos.contenedor}>
      <ScrollView contentContainerStyle={estilos.scroll} showsVerticalScrollIndicator={false} bounces={false}>
        {/* Encabezado en degradado con los colores del logo. */}
        <Animated.View style={estiloEntrada(entrada[0])}>
          <LinearGradient
            colors={[MARCA.cielo, MARCA.azul]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[estilos.encabezado, { paddingTop: insets.top + 14 }]}
          >
            <FondoEncabezado />

            <View style={estilos.barraSuperior}>
              <View style={estilos.filaSaludo} accessibilityLabel={`${textoSaludo}. ${fecha}`}>
                <Ionicons name={iconoSaludo} size={18} color={MARCA.oro} />
                <Text style={estilos.saludo} numberOfLines={1}>
                  {textoSaludo} · <Text style={estilos.fecha}>{fecha}</Text>
                </Text>
              </View>
              <PastillaConexion conexion={conexion} onReintentar={verificarConexion} animar={animar} />
            </View>

            {/* Quien esta en sesion (la seccion), en que sede, y como salir. */}
            <View style={estilos.filaSesion}>
              <View style={estilos.columnaSesion}>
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
              <Presionable
                onPress={confirmarCierre}
                hitSlop={6}
                accessibilityRole="button"
                accessibilityLabel={`Cerrar la sesión de ${sesion.empleado.nombre}`}
                estilo={estilos.botonSalir}
              >
                <Ionicons name="log-out-outline" size={18} color="#fecaca" />
                <Text style={estilos.botonSalirTexto}>Salir</Text>
              </Presionable>
            </View>
          </LinearGradient>
        </Animated.View>

        <View style={estilos.cuerpo}>
          {/* Acciones: la principal monta sobre el borde del encabezado. */}
          <Animated.View style={[estilos.acciones, estiloEntrada(entrada[1])]}>
            <AccionPrincipal
              cantidadHoy={resumen?.despachos ?? null}
              latir={animar && conexion === 'conectado'}
              onPress={() => ir('Despachos')}
            />
            {conRemisiones ? (
              <Presionable
                onPress={() => ir('Remisiones')}
                accessibilityRole="button"
                accessibilityLabel={`Remisiones. RM2, RM3 y RSF${resumen ? `. ${textoHoy(resumen.remisiones)}` : ''}`}
                estilo={[estilos.tarjeta, estilos.accionSecundaria]}
              >
                <View style={estilos.iconoSecundario}>
                  <Ionicons name="document-text" size={22} color={MARCA.oro} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={estilos.accionSecundariaTitulo}>Remisiones</Text>
                  <Text style={estilos.accionSecundariaTexto}>RM2, RM3 y RSF</Text>
                </View>
                {resumen ? <Text style={estilos.cuentaClara}>{textoHoy(resumen.remisiones)}</Text> : null}
                <Ionicons name="chevron-forward" size={20} color={NEUTRAL_400} />
              </Presionable>
            ) : null}

            {conexion === 'sin_conexion' ? (
              // Aviso visible solo cuando hace falta: sin servidor no se puede
              // enviar nada, mejor saberlo antes de tomar la foto.
              <Presionable
                onPress={verificarConexion}
                accessibilityRole="button"
                accessibilityLabel="No hay conexión con el servidor. Espera a tener señal antes de enviar."
                accessibilityHint="Toca para volver a verificar la conexión"
                estilo={estilos.avisoSinConexion}
              >
                <Ionicons name="cloud-offline-outline" size={20} color="#f87171" />
                <Text style={estilos.avisoSinConexionTexto}>
                  No hay conexión con el servidor. Espera a tener señal antes de enviar.
                </Text>
                <Ionicons name="refresh" size={18} color="#f87171" />
              </Presionable>
            ) : null}
          </Animated.View>

          <Animated.View style={estiloEntrada(entrada[2])}>
            <CarruselConsejos reducirMovimiento={reducirMovimiento} />
          </Animated.View>

          <Animated.View style={[estilos.seccion, estiloEntrada(entrada[3])]}>
            {/* Soporte en una sola fila, con el boton de WhatsApp a la derecha. */}
            <Presionable
              onPress={abrirWhatsapp}
              accessibilityRole="button"
              accessibilityLabel="¿Algo no funciona? Escríbele a soporte por WhatsApp"
              estilo={[estilos.tarjeta, estilos.soporte]}
            >
              <View style={estilos.soporteIcono}>
                <Ionicons name="headset-outline" size={20} color={MARCA.oro} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={estilos.soporteTitulo}>¿Algo no funciona?</Text>
                <Text style={estilos.soporteTexto}>Escríbele a soporte por WhatsApp</Text>
              </View>
              <View style={estilos.botonWhatsapp}>
                <Ionicons name="logo-whatsapp" size={22} color="#ffffff" />
              </View>
            </Presionable>

            <Text style={estilos.version}>{textoActualizacion()}</Text>
          </Animated.View>
        </View>
      </ScrollView>
    </View>
  );
}

const estilos = StyleSheet.create({
  contenedor: { flex: 1, backgroundColor: MARCA.noche },
  scroll: { flexGrow: 1, paddingBottom: 24 },
  cuerpo: { paddingHorizontal: 18, gap: 18 },
  seccion: { gap: 12 },

  // Encabezado: degradado con esquinas de abajo redondeadas. El relleno de
  // abajo deja lugar a la accion principal, que monta sobre el borde.
  encabezado: {
    paddingHorizontal: 20,
    paddingBottom: 62,
    gap: 18,
    borderBottomLeftRadius: 32,
    borderBottomRightRadius: 32,
    overflow: 'hidden',
  },
  animacionEncabezado: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 },
  // Grupo de lineas: mas grande que la tarjeta para que, girado, la cubra
  // entera; la tarjeta recorta lo que sobra (overflow hidden).
  lineas: {
    position: 'absolute',
    top: '-60%',
    height: '220%',
    flexDirection: 'row',
    gap: SEPARACION_LINEAS - 1.5,
  },
  linea: { width: 1.5, height: '100%', backgroundColor: 'rgba(255,255,255,0.06)' },
  barraSuperior: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  filaSaludo: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 7 },
  saludo: { flexShrink: 1, color: TEXTO_PRIMARIO, fontSize: 15, fontFamily: FUENTE_BODY_BOLD },
  fecha: { color: 'rgba(245,243,239,0.78)', fontFamily: FUENTE_BODY_SEMI },
  pastilla: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 16,
    borderWidth: 1,
    backgroundColor: VIDRIO_ENCABEZADO,
  },
  pastillaTexto: { fontSize: 13, fontFamily: FUENTE_BODY_SEMI },
  puntoZona: { width: 8, height: 8, alignItems: 'center', justifyContent: 'center' },
  punto: { position: 'absolute', width: 8, height: 8, borderRadius: 4 },

  filaSesion: { flexDirection: 'row', alignItems: 'flex-end', gap: 14 },
  columnaSesion: { flex: 1, gap: 10 },
  nombreSesion: { color: TEXTO_PRIMARIO, fontSize: 30, fontFamily: FUENTE_DISPLAY, lineHeight: 36 },
  chipLugar: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: VIDRIO_ENCABEZADO,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
  },
  chipLugarTexto: { flexShrink: 1, color: TEXTO_PRIMARIO, fontSize: 14, fontFamily: FUENTE_BODY_SEMI },
  // Rojo suave sobre el azul: se distingue sin gritar.
  botonSalir: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: 'rgba(8,22,51,0.4)',
    borderWidth: 1,
    borderColor: 'rgba(252,165,165,0.45)',
  },
  botonSalirTexto: { color: '#fecaca', fontSize: 14, fontFamily: FUENTE_BODY_SEMI },

  acciones: { gap: 12, marginTop: -40 },
  accionPrincipal: {
    minHeight: 96,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 16,
    paddingVertical: 16,
    borderRadius: 24,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.3,
    shadowRadius: 18,
    elevation: 10,
  },
  discoCamara: {
    width: 58,
    height: 58,
    borderRadius: 29,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: MARCA.tinta,
  },
  anilloCamara: {
    position: 'absolute',
    width: 58,
    height: 58,
    borderRadius: 29,
    borderWidth: 2,
    borderColor: MARCA.tinta,
  },
  accionPrincipalTextos: { flex: 1, gap: 2 },
  accionPrincipalTitulo: { color: MARCA.tinta, fontSize: 20, fontFamily: FUENTE_DISPLAY, lineHeight: 25 },
  accionPrincipalTexto: { color: 'rgba(11,29,69,0.78)', fontSize: 14, fontFamily: FUENTE_BODY_SEMI },
  accionPrincipalLado: { alignItems: 'flex-end', gap: 6 },
  cuentaOscura: {
    color: MARCA.tinta,
    fontSize: 12.5,
    fontFamily: FUENTE_BODY_BOLD,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(11,29,69,0.12)',
    overflow: 'hidden',
  },
  accionSecundaria: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: 14, minHeight: 72 },
  iconoSecundario: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(245,197,66,0.14)',
  },
  accionSecundariaTitulo: { color: TEXTO_PRIMARIO, fontSize: 17, fontFamily: FUENTE_BODY_BOLD },
  accionSecundariaTexto: { color: NEUTRAL_400, fontSize: 13.5, fontFamily: FUENTE_BODY },
  cuentaClara: {
    color: MARCA.oro,
    fontSize: 12.5,
    fontFamily: FUENTE_BODY_BOLD,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: 'rgba(245,197,66,0.12)',
    overflow: 'hidden',
  },

  tarjeta: {
    gap: 12,
    padding: 18,
    borderRadius: 22,
    backgroundColor: SUPERFICIE,
    borderWidth: 1,
    borderColor: BORDE_SUPERFICIE,
  },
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

  consejo: { gap: 10, padding: 16 },
  // Alto minimo fijo: los consejos tienen largos distintos y sin esto la
  // tarjeta "saltaria" de alto en cada cambio.
  consejoFila: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, minHeight: 62 },
  consejoIcono: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  consejoTexto: { flex: 1, color: TEXTO_PRIMARIO, fontSize: 15, fontFamily: FUENTE_BODY, lineHeight: 21 },
  consejoPie: { flexDirection: 'row', justifyContent: 'space-between', paddingLeft: 52 },
  consejoPieTexto: { color: NEUTRAL_400, fontSize: 12.5, fontFamily: FUENTE_BODY_SEMI },

  soporte: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  soporteIcono: {
    width: 42,
    height: 42,
    borderRadius: 13,
    backgroundColor: 'rgba(245,197,66,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  soporteTitulo: { color: TEXTO_PRIMARIO, fontSize: 15, fontFamily: FUENTE_BODY_SEMI },
  soporteTexto: { color: NEUTRAL_400, fontSize: 13.5, fontFamily: FUENTE_BODY },
  botonWhatsapp: {
    width: 46,
    height: 46,
    borderRadius: 23,
    backgroundColor: '#1faa59',
    alignItems: 'center',
    justifyContent: 'center',
  },

  version: { color: NEUTRAL_400, fontSize: 12.5, fontFamily: FUENTE_BODY, textAlign: 'center', paddingTop: 4 },
});
