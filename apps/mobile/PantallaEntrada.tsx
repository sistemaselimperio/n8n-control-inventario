// Lo primero que se ve al abrir la app: el login por PIN (PantallaLogin) sobre
// un fondo propio con los colores del logo (ver MARCA en vidrio.tsx) --
// degradado diagonal de cielo azul a azul noche, una grilla tecnica fina que
// se desvanece hacia abajo y tres haces de luz diagonales, todo quieto (ver
// FondoEntrada). Sobrio a proposito: nada de circulos ni manchas de color. Encima, todo es vidrio con
// desenfoque real (ver vidrio.tsx): portada con el saludo y el nombre de la
// empresa y, debajo, el login del bodeguero solo con PIN (ver PantallaPin.tsx:
// no se elige persona, el servidor la identifica por el PIN). Al entrar, la
// sesion queda para todas las tabs (ver SesionContext.tsx): Despachos y
// Remisiones.
//
// El celular lo comparten varios bodegueros: solo se recuerda la SEDE (ver
// recuerdoLogin.ts), asi que se abre directo en el teclado del PIN.
import { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Image,
  Platform,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { BlurTargetView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';

import PantallaPin from './PantallaPin';
import { SOPORTE, abrirEnlace, estiloEntrada, saludo, useEntrada, useReducirMovimiento } from './PantallaInicio';
import { guardarRecuerdo, leerRecuerdo, type RecuerdoLogin } from './recuerdoLogin';
import type { Sesion } from './SesionContext';
import { FUENTE_BODY_BOLD, FUENTE_BODY_SEMI, FUENTE_DISPLAY, TEXTO_PRIMARIO } from './tema';
import { MARCA, ProveedorFondo } from './vidrio';

const LOGO = require('./assets/logo-empresa.jpg');
// Ya no se recuerda el largo del PIN (no hay persona elegida); valor de relleno.
const PIN_MAX_RECORDADO = 6;

export default function PantallaEntrada({ onLogin }: { onLogin: (sesion: Sesion) => void }) {
  const reducirMovimiento = useReducirMovimiento();
  // Hasta leer el recuerdo (un archivo chico, casi instantaneo) solo se ve el
  // fondo, para no mostrar un area y saltar a otra.
  const [recuerdo, setRecuerdo] = useState<RecuerdoLogin | null>(null);
  // Lo que los Vidrio desenfocan en iOS (en Android no hay desenfoque, ver vidrio.tsx).
  const objetivoDesenfoque = useRef<View | null>(null);

  useEffect(() => {
    leerRecuerdo().then(setRecuerdo);
  }, []);

  return (
    <View style={estilos.contenedor}>
      {Platform.OS === 'android' ? (
        <View ref={objetivoDesenfoque} style={StyleSheet.absoluteFill}>
          <FondoEntrada />
        </View>
      ) : (
        <BlurTargetView ref={objetivoDesenfoque} style={StyleSheet.absoluteFill}>
          <FondoEntrada />
        </BlurTargetView>
      )}
      <ProveedorFondo value={objetivoDesenfoque}>
        {recuerdo ? <Entrada recuerdo={recuerdo} onLogin={onLogin} reducirMovimiento={reducirMovimiento} /> : null}
      </ProveedorFondo>
    </View>
  );
}

const PASO_GRILLA = 32;

// Fondo QUIETO a proposito: degradado diagonal cielo -> azul -> azul noche, una
// grilla fina de lineas (como papel tecnico) que se desvanece hacia abajo y
// tres haces de luz diagonales fijos (blanco, dorado y verde de la marca).
// Sin animacion: en iOS el vidrio de las tarjetas (expo-blur) desenfoca lo que
// tiene detras y recalcula ese desenfoque cada vez que el fondo cambia; quieto,
// se calcula una sola vez. En Android el vidrio ya no desenfoca.
function FondoEntrada() {
  const { width, height } = useWindowDimensions();
  const columnas = Math.ceil(width / PASO_GRILLA) + 1;
  const filas = Math.ceil(height / PASO_GRILLA) + 1;
  const haz = (x: number) => ({ transform: [{ translateX: x }, { rotate: '-24deg' }] });

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <LinearGradient
        colors={[MARCA.cielo, MARCA.azul, MARCA.noche]}
        locations={[0, 0.45, 0.9]}
        start={{ x: 0, y: 0 }}
        end={{ x: 0.7, y: 1 }}
        style={StyleSheet.absoluteFill}
      />

      {/* Grilla fina: lineas verticales y horizontales cada PASO_GRILLA. */}
      <View style={StyleSheet.absoluteFill}>
        {Array.from({ length: columnas }, (_, i) => (
          <View key={`c${i}`} style={[estilos.lineaGrilla, { left: i * PASO_GRILLA, top: 0, bottom: 0, width: 1 }]} />
        ))}
        {Array.from({ length: filas }, (_, i) => (
          <View key={`f${i}`} style={[estilos.lineaGrilla, { top: i * PASO_GRILLA, left: 0, right: 0, height: 1 }]} />
        ))}
      </View>
      {/* La grilla se desvanece hacia abajo: arriba se ve, abajo queda liso. */}
      <LinearGradient
        colors={['rgba(8,22,51,0)', MARCA.noche]}
        locations={[0.25, 0.85]}
        style={StyleSheet.absoluteFill}
      />

      {/* Haces de luz diagonales, fijos. */}
      <View style={[estilos.haz, { height: height * 1.6, top: -height * 0.3 }, haz(width * 0.05)]}>
        <LinearGradient
          colors={['rgba(255,255,255,0)', 'rgba(255,255,255,0.14)', 'rgba(255,255,255,0)']}
          start={{ x: 0, y: 0.5 }}
          end={{ x: 1, y: 0.5 }}
          style={StyleSheet.absoluteFill}
        />
      </View>
      <View style={[estilos.haz, estilos.hazAngosto, { height: height * 1.6, top: -height * 0.3 }, haz(width * 0.68)]}>
        <LinearGradient
          colors={['rgba(245,197,66,0)', 'rgba(245,197,66,0.12)', 'rgba(245,197,66,0)']}
          start={{ x: 0, y: 0.5 }}
          end={{ x: 1, y: 0.5 }}
          style={StyleSheet.absoluteFill}
        />
      </View>
      {/* Tercer haz, verde de la marca (#3D8E33). */}
      <View style={[estilos.haz, { height: height * 1.6, top: -height * 0.3 }, haz(width * 0.36)]}>
        <LinearGradient
          colors={['rgba(61,142,51,0)', 'rgba(61,142,51,0.2)', 'rgba(61,142,51,0)']}
          start={{ x: 0, y: 0.5 }}
          end={{ x: 1, y: 0.5 }}
          style={StyleSheet.absoluteFill}
        />
      </View>
    </View>
  );
}

function Entrada({
  recuerdo,
  onLogin,
  reducirMovimiento,
}: {
  recuerdo: RecuerdoLogin;
  onLogin: (sesion: Sesion) => void;
  reducirMovimiento: boolean;
}) {
  const entrada = useEntrada(1, reducirMovimiento);
  const [{ texto: textoSaludo, icono: iconoSaludo }] = useState(() => saludo(new Date().getHours()));

  // Recuerda la sede del celular y recien ahi abre la sesion. El celular lo
  // comparten varios bodegueros: usuarioId/largoPin se siguen guardando solo
  // por compatibilidad con el formato de recuerdoLogin.ts, ya no se usan.
  const entrar = (sesion: Sesion, lugarId: string, usuarioId: string, largoPin: number) => {
    guardarRecuerdo({
      usuarios: { ...recuerdo.usuarios, [sesion.tipo]: { lugarId, usuarioId, largoPin } },
    });
    onLogin(sesion);
  };

  // Quien no puede entrar no tiene otra forma de pedir soporte desde la app.
  const ayuda = {
    texto: '¿No puedes entrar? Escríbenos',
    icono: 'logo-whatsapp' as const,
    onPress: () =>
      abrirEnlace(
        `https://wa.me/${SOPORTE.telefonoInternacional}?text=${encodeURIComponent(`Hola ${SOPORTE.nombre}, no puedo entrar a la app de despachos.`)}`,
        'WhatsApp'
      ),
  };

  // Encabezado compacto, sin tarjeta: el login muestra solo lo necesario para
  // entrar (sede, personal, PIN). Logo con anillo verde, nombre de la empresa
  // en una linea con "El Imperio" en dorado, el saludo como pastilla a la
  // derecha y, debajo, una raya corta dorado/verde de la marca.
  const encabezado = (
    <Animated.View style={[estilos.encabezado, estiloEntrada(entrada[0])]}>
      <View style={estilos.filaMarca}>
        <View style={estilos.marcoLogo}>
          <Image source={LOGO} style={estilos.logo} resizeMode="cover" accessibilityLabel="Logo de la empresa" />
        </View>
        <View style={estilos.textosMarca}>
          <Text
            style={estilos.nombre}
            numberOfLines={1}
            accessibilityRole="header"
            accessibilityLabel="Comercializadora El Imperio, control de despachos"
          >
            El Imperio
          </Text>
          <Text style={estilos.lema} numberOfLines={1} importantForAccessibility="no">
            Control de despachos
          </Text>
        </View>
        <View style={estilos.pastillaSaludo}>
          <Ionicons name={iconoSaludo} size={13} color={MARCA.oro} />
          <Text style={estilos.saludoTexto} numberOfLines={1}>
            {textoSaludo}
          </Text>
        </View>
      </View>

      {/* Raya de marca: dorado y verde del logo. */}
      <View style={estilos.rayaMarca} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <View style={[estilos.raya, { backgroundColor: MARCA.oro }]} />
        <View style={[estilos.raya, { backgroundColor: MARCA.verde }]} />
      </View>
    </Animated.View>
  );

  return (
    <PantallaPin
      encabezado={encabezado}
      onLogin={(empleado, sede) => entrar({ tipo: 'bodega', empleado, sede }, sede.id, empleado.id, PIN_MAX_RECORDADO)}
      sedeRecordadaId={recuerdo.usuarios.bodega?.lugarId}
      accionExtra={ayuda}
    />
  );
}

const estilos = StyleSheet.create({
  contenedor: { flex: 1, backgroundColor: MARCA.noche },

  lineaGrilla: { position: 'absolute', backgroundColor: 'rgba(255,255,255,0.06)' },
  // Haz de luz: franja alta y girada; el degradado horizontal la hace suave.
  haz: { position: 'absolute', left: 0, width: 200 },
  hazAngosto: { width: 120 },

  encabezado: { gap: 14, paddingTop: 12, paddingHorizontal: 4 },

  filaMarca: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  // Logo con anillo verde de la marca.
  marcoLogo: {
    width: 48,
    height: 48,
    borderRadius: 15,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: MARCA.verde,
  },
  logo: { width: '100%', height: '100%' },
  textosMarca: { flex: 1 },
  nombre: { color: MARCA.oro, fontSize: 22, fontFamily: FUENTE_DISPLAY, lineHeight: 26 },
  lema: { color: 'rgba(245,243,239,0.72)', fontSize: 13, fontFamily: FUENTE_BODY_SEMI },
  // Saludo como pastilla de vidrio tenue, a la derecha.
  pastillaSaludo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(255,255,255,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
  },
  saludoTexto: {
    color: TEXTO_PRIMARIO,
    fontSize: 11,
    fontFamily: FUENTE_BODY_BOLD,
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },
  // Raya corta dorado/verde debajo de la marca.
  rayaMarca: { flexDirection: 'row', width: 56, height: 3, borderRadius: 2, overflow: 'hidden' },
  raya: { flex: 1 },
});
