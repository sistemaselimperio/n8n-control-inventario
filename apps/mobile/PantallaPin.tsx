import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Animated, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import { fetchSedes, loginSoloPin, type Empleado, type Sede } from './api';
import EvitarTeclado from './EvitarTeclado';
import { mensajeError } from './errorMessages';
import { useReducirMovimiento } from './PantallaInicio';
import { BotonDegradado, MARCA, vibrar } from './vidrio';
import { FUENTE_BODY, FUENTE_BODY_BOLD, FUENTE_BODY_SEMI, FUENTE_DISPLAY, NEUTRAL_400, TEXTO_PRIMARIO } from './tema';

// Login solo con PIN (ver POST /auth/pin/solo en el backend). Cada usuario es
// una SECCION (ej. "Bodega Polo Sur") que comparte un celular; el PIN la
// identifica y la sede sale de la ficha de la seccion (empleado.sede_id), asi
// que no se elige ni persona ni sede: una sola pantalla con el PIN.
//
// El PIN se escribe con el teclado numerico del telefono: un campo invisible
// encima de los 6 recuadros recibe los digitos (tocarlos vuelve a abrir el
// teclado). Con 6 digitos entra solo; con 4 o 5 se toca "Ingresar". Al entrar,
// los recuadros pasan a verde y se saluda a la seccion con su sede un instante
// antes de abrir Inicio: como el celular es compartido, confirma quien entro.
//
// Animaciones al minimo: los celulares de bodega son de gama baja. Solo queda
// la sacudida corta del PIN incorrecto (una vez, en el hilo nativo); nada en
// bucle ni entradas animadas.

const PIN_MIN = 4;
const PIN_MAX = 6;
// Cuanto se ve el saludo antes de abrir Inicio.
const BIENVENIDA_MS = 800;
const MENSAJE_SIN_SEDE = 'Tu sección no tiene una sede activa. Pide a un administrador que la revise.';

type AccionExtra = { texto: string; icono: keyof typeof Ionicons.glyphMap; onPress: () => void };
type Bienvenida = { empleado: Empleado; sede: Sede };

export default function PantallaPin({
  onLogin,
  encabezado,
  accionExtra,
}: {
  onLogin: (empleado: Empleado, sede: Sede) => void;
  // Marca de PantallaEntrada: va arriba de todo.
  encabezado?: ReactNode;
  accionExtra?: AccionExtra;
}) {
  const insets = useSafeAreaInsets();
  const reducirMovimiento = useReducirMovimiento();

  const [pin, setPin] = useState('');
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [bienvenida, setBienvenida] = useState<Bienvenida | null>(null);
  const sacudida = useRef(new Animated.Value(0)).current;

  // Las sedes se piden apenas abre la pantalla (y quedan en la cache de
  // api.ts), asi al entrar la sede de la seccion ya esta a mano. Si falla, se
  // vuelve a pedir al ingresar.
  const sedesPedidas = useRef<Promise<Sede[]> | null>(null);
  const pedirSedes = () => {
    if (!sedesPedidas.current) {
      sedesPedidas.current = fetchSedes().catch((err) => {
        sedesPedidas.current = null;
        throw err;
      });
    }
    return sedesPedidas.current;
  };

  useEffect(() => {
    pedirSedes().catch(() => {});
  }, []);

  // Si la pantalla se cierra durante el saludo, no se abre Inicio despues.
  const temporizador = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (temporizador.current) clearTimeout(temporizador.current);
  }, []);

  const sacudir = () => {
    if (reducirMovimiento) return;
    sacudida.setValue(0);
    Animated.sequence(
      [10, -10, 7, -7, 3, 0].map((x) => Animated.timing(sacudida, { toValue: x, duration: 50, useNativeDriver: true }))
    ).start();
  };

  const fallar = (mensaje: string) => {
    vibrar.error();
    setError(mensaje);
    setPin('');
    sacudir();
  };

  const ingresar = async (pinIngresado: string) => {
    if (pinIngresado.length < PIN_MIN || cargando || bienvenida) return;
    setCargando(true);
    setError(null);
    try {
      const empleado = await loginSoloPin(pinIngresado);
      // Roles que no usan esta app (el backend igual los frena al operar).
      if (empleado.rol === 'faia_viewer') {
        fallar('Este usuario es solo para ver fotos FAIA. Entra desde el panel en la computadora.');
        return;
      }
      if (empleado.rol === 'punto_venta') {
        fallar('Este usuario ya no usa la app. El mostrador trabaja desde el panel web.');
        return;
      }
      const sede = (await pedirSedes()).find((s) => s.id === empleado.sede_id);
      if (!sede) {
        fallar(MENSAJE_SIN_SEDE);
        return;
      }
      vibrar.exito();
      Keyboard.dismiss();
      setBienvenida({ empleado, sede });
      temporizador.current = setTimeout(() => onLogin(empleado, sede), BIENVENIDA_MS);
    } catch (err) {
      fallar(mensajeError(err, 'login'));
    } finally {
      setCargando(false);
    }
  };

  const cambiarPin = (texto: string) => {
    if (cargando || bienvenida) return;
    const nuevo = texto.replace(/[^0-9]/g, '').slice(0, PIN_MAX);
    setPin(nuevo);
    setError(null);
    if (nuevo.length === PIN_MAX) ingresar(nuevo);
  };

  const campo = useRef<TextInput>(null);
  const bloqueado = cargando || bienvenida !== null;

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <EvitarTeclado>
        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 12 }]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {encabezado}

          <View style={styles.cuerpo}>
            <View style={styles.cabecera}>
              <Text style={styles.titulo} accessibilityRole="header">
                Ingresa tu PIN
              </Text>
              <Text style={styles.subtitulo}>Usa el PIN de tu sección.</Text>
            </View>

            {/* Recuadros del PIN; el campo real va encima, transparente, asi que
                tocar cualquiera abre el teclado numerico del telefono. */}
            <Animated.View style={[styles.zonaRanuras, { transform: [{ translateX: sacudida }] }]}>
              <View style={styles.ranuras} importantForAccessibility="no-hide-descendants">
                {Array.from({ length: PIN_MAX }, (_, i) => (
                  <Ranura
                    key={i}
                    llena={i < pin.length || bienvenida !== null}
                    activa={!bloqueado && i === pin.length}
                    opcional={i >= PIN_MIN}
                    conError={error !== null}
                    exito={bienvenida !== null}
                  />
                ))}
              </View>
              <TextInput
                ref={campo}
                value={pin}
                onChangeText={cambiarPin}
                keyboardType="number-pad"
                secureTextEntry
                maxLength={PIN_MAX}
                autoFocus
                caretHidden
                contextMenuHidden
                editable={!bloqueado}
                onSubmitEditing={() => ingresar(pin)}
                accessibilityLabel={`PIN, ${pin.length} de ${PIN_MAX} dígitos escritos`}
                style={styles.campoInvisible}
              />
            </Animated.View>

            {bienvenida ? (
              <Saludo bienvenida={bienvenida} />
            ) : (
              <>
                <View style={styles.zonaMensaje}>
                  {cargando ? (
                    <View style={styles.filaCargando}>
                      <ActivityIndicator color={MARCA.oro} size="small" />
                      <Text style={styles.cargandoTexto}>Verificando…</Text>
                    </View>
                  ) : error ? (
                    <View style={styles.filaError} accessibilityLiveRegion="polite">
                      <Ionicons name="alert-circle" size={17} color="#fca5a5" />
                      <Text style={styles.error}>{error}</Text>
                    </View>
                  ) : (
                    <Text style={styles.pista}>
                      {pin.length >= PIN_MIN && pin.length < PIN_MAX
                        ? 'Si tu PIN es de este largo, toca Ingresar'
                        : 'Toca los recuadros si no ves el teclado'}
                    </Text>
                  )}
                </View>

                <BotonDegradado
                  texto="Ingresar"
                  onPress={() => ingresar(pin)}
                  deshabilitado={pin.length < PIN_MIN}
                  cargando={cargando}
                />
              </>
            )}
          </View>

          {accionExtra && !bienvenida ? (
            <Pressable
              onPress={accionExtra.onPress}
              accessibilityRole="button"
              style={({ pressed }) => [styles.botonAccionExtra, pressed && { opacity: 0.7 }]}
            >
              <Ionicons name={accionExtra.icono} size={16} color={NEUTRAL_400} />
              <Text style={styles.botonAccionExtraTexto}>{accionExtra.texto}</Text>
            </Pressable>
          ) : null}
        </ScrollView>
      </EvitarTeclado>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Un recuadro del PIN, sin animaciones: el que sigue lleva borde dorado,
// los llenos un punto dorado y, al entrar, todos pasan a verde.
function Ranura({
  llena,
  activa,
  opcional,
  conError,
  exito,
}: {
  llena: boolean;
  activa: boolean;
  opcional: boolean;
  conError: boolean;
  exito: boolean;
}) {
  return (
    <View
      style={[
        styles.ranura,
        opcional && !llena && styles.ranuraOpcional,
        llena && styles.ranuraLlena,
        activa && styles.ranuraActiva,
        conError && styles.ranuraError,
        exito && styles.ranuraExito,
      ]}
    >
      {llena ? <View style={[styles.punto, exito && styles.puntoExito, conError && styles.puntoError]} /> : null}
    </View>
  );
}

// Saludo al entrar: confirma que seccion entro y en que sede.
function Saludo({ bienvenida }: { bienvenida: Bienvenida }) {
  return (
    <View
      style={styles.saludo}
      accessibilityLiveRegion="polite"
      accessibilityLabel={`Hola, ${bienvenida.empleado.nombre}. Sede ${bienvenida.sede.nombre}`}
    >
      <View style={styles.saludoIcono}>
        <Ionicons name="checkmark" size={22} color="#fff" />
      </View>
      <View style={styles.saludoTextos}>
        <Text style={styles.saludoNombre} numberOfLines={2}>
          Hola, {bienvenida.empleado.nombre}
        </Text>
        <View style={styles.saludoSede}>
          <Ionicons name="location" size={13} color={MARCA.oro} />
          <Text style={styles.saludoSedeTexto} numberOfLines={1}>
            {bienvenida.sede.nombre}
          </Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // Transparente: el fondo lo pone PantallaEntrada.
  container: { flex: 1 },
  scrollView: { flex: 1 },
  scroll: { flexGrow: 1, paddingHorizontal: 20, paddingTop: 8, gap: 18 },
  // Centrado en el alto libre entre la marca y la ayuda.
  cuerpo: { flexGrow: 1, justifyContent: 'center', gap: 18, paddingVertical: 12 },

  cabecera: { alignItems: 'center', gap: 6, marginBottom: 6 },
  titulo: { color: TEXTO_PRIMARIO, fontSize: 30, fontFamily: FUENTE_DISPLAY, lineHeight: 36, textAlign: 'center' },
  subtitulo: { color: 'rgba(245,243,239,0.72)', fontSize: 15, fontFamily: FUENTE_BODY, lineHeight: 21, textAlign: 'center' },

  zonaRanuras: { justifyContent: 'center' },
  ranuras: { flexDirection: 'row', justifyContent: 'center', gap: 9 },
  ranura: {
    flex: 1,
    maxWidth: 56,
    height: 66,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    backgroundColor: 'rgba(8,22,51,0.55)',
    borderWidth: 1.5,
    borderColor: 'rgba(255,255,255,0.24)',
  },
  // Digitos 5 y 6: opcionales (PIN de 4 a 6), mas tenues.
  ranuraOpcional: { borderColor: 'rgba(255,255,255,0.11)', backgroundColor: 'rgba(8,22,51,0.3)' },
  ranuraLlena: { borderColor: 'rgba(245,197,66,0.55)', backgroundColor: 'rgba(245,197,66,0.08)' },
  ranuraError: { borderColor: 'rgba(248,113,113,0.75)', backgroundColor: 'rgba(248,113,113,0.08)' },
  ranuraActiva: { borderWidth: 2.5, borderColor: MARCA.oro },
  ranuraExito: { borderColor: MARCA.verde, backgroundColor: MARCA.verde },
  punto: { width: 15, height: 15, borderRadius: 7.5, backgroundColor: MARCA.oro },
  puntoExito: { backgroundColor: '#fff' },
  puntoError: { backgroundColor: '#fca5a5' },
  // Campo real encima de los recuadros: invisible pero tocable.
  campoInvisible: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, opacity: 0.02, color: 'transparent' },

  // Alto fijo: el mensaje aparece y desaparece sin mover el boton.
  zonaMensaje: { minHeight: 40, justifyContent: 'center', paddingHorizontal: 8 },
  filaCargando: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  cargandoTexto: { color: TEXTO_PRIMARIO, fontSize: 15, fontFamily: FUENTE_BODY_SEMI },
  filaError: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  error: { flexShrink: 1, color: '#fca5a5', fontSize: 15, fontFamily: FUENTE_BODY_SEMI, textAlign: 'center' },
  pista: { color: NEUTRAL_400, fontSize: 14, fontFamily: FUENTE_BODY, textAlign: 'center' },

  saludo: {
    minHeight: 96,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 18,
    borderRadius: 22,
    backgroundColor: 'rgba(61,142,51,0.16)',
    borderWidth: 1,
    borderColor: 'rgba(61,142,51,0.55)',
  },
  saludoIcono: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: MARCA.verde,
  },
  saludoTextos: { flex: 1, gap: 4 },
  saludoNombre: { color: TEXTO_PRIMARIO, fontSize: 19, fontFamily: FUENTE_BODY_BOLD, lineHeight: 24 },
  saludoSede: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  saludoSedeTexto: { flexShrink: 1, color: 'rgba(245,243,239,0.8)', fontSize: 14, fontFamily: FUENTE_BODY_SEMI },

  botonAccionExtra: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  botonAccionExtraTexto: { color: NEUTRAL_400, fontSize: 14, fontFamily: FUENTE_BODY_SEMI },
});
