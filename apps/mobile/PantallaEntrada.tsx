// Lo primero que se ve al abrir la app: el login por PIN (PantallaLogin) sobre
// un fondo propio con los colores del logo (ver MARCA en vidrio.tsx) --
// degradado diagonal de cielo azul a azul noche, una grilla tecnica fina que
// se desvanece hacia abajo y tres haces de luz diagonales, todo quieto (ver
// FondoEntrada). Sobrio a proposito: nada de circulos ni manchas de color. Encima, todo es vidrio con
// desenfoque real (ver vidrio.tsx): portada con el saludo y el nombre de la
// empresa y, debajo, el login del bodeguero por PIN. Al entrar, la sesion
// queda para todas las tabs (ver SesionContext.tsx): Despachos y Remisiones.
//
// Si el celular ya tiene un acceso recordado (ver recuerdoLogin.ts) se abre
// con la sede de la ultima persona ya elegida.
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

import type { Empleado, Sede } from './api';
import PantallaLogin from './PantallaLogin';
import { SOPORTE, abrirEnlace, estiloEntrada, saludo, useEntrada, useReducirMovimiento } from './PantallaInicio';
import { guardarRecuerdo, leerRecuerdo, type RecuerdoLogin } from './recuerdoLogin';
import type { Sesion } from './SesionContext';
import { FUENTE_BODY_BOLD, FUENTE_BODY_SEMI, FUENTE_DISPLAY, TEXTO_PRIMARIO } from './tema';
import { MARCA, ProveedorFondo, Vidrio } from './vidrio';

const LOGO = require('./assets/logo-empresa.jpg');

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

  // Recuerda quien entro (y el largo de su PIN) y recien ahi abre la sesion.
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

  // Portada: tarjeta de marca de vidrio -- logo a la izquierda; saludo,
  // nombre y "El Imperio" en dorado a la derecha; debajo el lema y, en el
  // borde inferior, la franja dorado/verde.
  const encabezado = (
    <View style={estilos.encabezado}>
      <Animated.View style={estiloEntrada(entrada[0])}>
        <Vidrio style={estilos.tarjetaMarca} intensidad={40}>
          <View style={estilos.filaMarca}>
            <View style={estilos.marcoLogo}>
              <Image source={LOGO} style={estilos.logo} resizeMode="cover" accessibilityLabel="Logo de la empresa" />
            </View>
            <View style={estilos.textosMarca}>
              <View style={estilos.filaSaludo}>
                <Ionicons name={iconoSaludo} size={13} color={MARCA.oro} />
                <Text style={estilos.saludoTexto}>{textoSaludo}</Text>
              </View>
              <Text style={estilos.nombre} accessibilityRole="header" accessibilityLabel="Comercializadora El Imperio">
                Comercializadora
              </Text>
              <Text style={estilos.nombreDestacado} importantForAccessibility="no">
                El Imperio
              </Text>
            </View>
          </View>

          <View style={estilos.separador} />
          <View style={estilos.filaLema}>
            <View style={estilos.iconoLema}>
              <Ionicons name="cube-outline" size={14} color={TEXTO_PRIMARIO} />
            </View>
            <Text style={estilos.lema}>Control de despachos</Text>
          </View>

          {/* Franja de marca en el borde inferior: dorado y verde del logo. */}
          <View style={estilos.franjaMarca} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <View style={[estilos.franja, { backgroundColor: MARCA.oro }]} />
            <View style={[estilos.franja, { backgroundColor: MARCA.verde }]} />
          </View>
        </Vidrio>
      </Animated.View>
    </View>
  );

  return (
    <PantallaLogin
      encabezado={encabezado}
      onLogin={(empleado, sede, largoPin) =>
        entrar({ tipo: 'bodega', empleado: empleado as Empleado, sede: sede as Sede }, sede.id, empleado.id, largoPin)
      }
      usuarioRecordado={recuerdo.usuarios.bodega}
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

  encabezado: { gap: 18, paddingTop: 12 },

  // Tarjeta de marca.
  tarjetaMarca: { borderRadius: 26, paddingHorizontal: 18, paddingTop: 18, paddingBottom: 20, gap: 14 },
  filaMarca: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  // Logo con anillo verde de la marca.
  marcoLogo: {
    width: 76,
    height: 76,
    borderRadius: 22,
    overflow: 'hidden',
    borderWidth: 2.5,
    borderColor: MARCA.verde,
  },
  logo: { width: '100%', height: '100%' },
  textosMarca: { flex: 1 },
  filaSaludo: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 },
  saludoTexto: {
    color: MARCA.oro,
    fontSize: 12,
    fontFamily: FUENTE_BODY_BOLD,
    textTransform: 'uppercase',
    letterSpacing: 1.2,
  },
  nombre: { color: TEXTO_PRIMARIO, fontSize: 24, fontFamily: FUENTE_DISPLAY, lineHeight: 28 },
  nombreDestacado: { color: MARCA.oro, fontSize: 24, fontFamily: FUENTE_DISPLAY, lineHeight: 28 },
  separador: { height: 1, backgroundColor: 'rgba(255,255,255,0.12)' },
  filaLema: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconoLema: {
    width: 26,
    height: 26,
    borderRadius: 8,
    backgroundColor: MARCA.verde,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lema: { flex: 1, color: 'rgba(245,243,239,0.82)', fontSize: 14, fontFamily: FUENTE_BODY_SEMI },
  // Franja dorado/verde pegada al borde inferior de la tarjeta.
  franjaMarca: { position: 'absolute', left: 0, right: 0, bottom: 0, height: 4, flexDirection: 'row' },
  franja: { flex: 1 },
});
