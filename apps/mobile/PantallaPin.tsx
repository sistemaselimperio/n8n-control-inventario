import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Animated, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';

import { fetchSedes, loginSoloPin, type Empleado, type Sede } from './api';
import EvitarTeclado from './EvitarTeclado';
import { mensajeError } from './errorMessages';
import { Presionable, useReducirMovimiento } from './PantallaInicio';
import { BotonDegradado, MARCA, Vidrio, vibrar } from './vidrio';
import {
  FUENTE_BODY_SEMI,
  FUENTE_DISPLAY,
  FUENTE_DISPLAY_SEMI,
  NEUTRAL_400,
  NEUTRAL_500,
  TEXTO_PRIMARIO,
} from './tema';

// Login del bodeguero solo con PIN (ver POST /auth/pin/solo en el backend):
// no se elige persona, el servidor la identifica por su PIN (unico entre
// personal activo). El celular es compartido por varios bodegueros, asi que lo
// unico que se recuerda es la SEDE del celular (ver recuerdoLogin.ts):
//   - con sede recordada (y que aun exista) se abre directo el PIN, con una
//     pastilla "Sede: X · Cambiar";
//   - con una sola sede se elige sola;
//   - si no hay sede se elige primero y despues se pide el PIN.
// Con 6 digitos entra solo; con 4 o 5 se toca "Ingresar".
// PantallaLogin.tsx (elegir lugar + persona + PIN) queda para otros usos.

const PIN_MIN = 4;
const PIN_MAX = 6;
// El indicador de carga solo aparece si la respuesta tarda mas que esto (con
// la cache de cache.ts la lista de sedes suele responder al instante).
const ESPERA_INDICADOR_MS = 200;

type AccionExtra = { texto: string; icono: keyof typeof Ionicons.glyphMap; onPress: () => void };

export default function PantallaPin({
  onLogin,
  encabezado,
  sedeRecordadaId,
  accionExtra,
}: {
  onLogin: (empleado: Empleado, sede: Sede) => void;
  // Marca de PantallaEntrada: va arriba de todo.
  encabezado?: ReactNode;
  sedeRecordadaId?: string;
  accionExtra?: AccionExtra;
}) {
  const insets = useSafeAreaInsets();
  const reducirMovimiento = useReducirMovimiento();

  const [sedes, setSedes] = useState<Sede[]>([]);
  const [cargandoSedes, setCargandoSedes] = useState(false);
  const [errorSedes, setErrorSedes] = useState<string | null>(null);
  const [sede, setSede] = useState<Sede | null>(null);
  // Hay sedes para elegir y ninguna elegida (o se toco "Cambiar").
  const [eligiendoSede, setEligiendoSede] = useState(false);

  const [pin, setPin] = useState('');
  const [cargandoLogin, setCargandoLogin] = useState(false);
  const [errorLogin, setErrorLogin] = useState<string | null>(null);
  const sacudida = useRef(new Animated.Value(0)).current;

  const cargarSedes = () => {
    setErrorSedes(null);
    const indicador = setTimeout(() => setCargandoSedes(true), ESPERA_INDICADOR_MS);
    fetchSedes()
      .then((lista) => {
        setSedes(lista);
        const recordada = lista.find((s) => s.id === sedeRecordadaId);
        if (lista.length === 1) setSede(lista[0]);
        else if (recordada) setSede(recordada);
        else setEligiendoSede(lista.length > 1);
      })
      .catch((err) => setErrorSedes(mensajeError(err, 'sedes')))
      .finally(() => {
        clearTimeout(indicador);
        setCargandoSedes(false);
      });
  };

  useEffect(() => {
    cargarSedes();
  }, []);

  const elegirSede = (elegida: Sede) => {
    vibrar.seleccion();
    setSede(elegida);
    setEligiendoSede(false);
    setPin('');
    setErrorLogin(null);
  };

  const sacudir = () => {
    if (reducirMovimiento) return;
    sacudida.setValue(0);
    Animated.sequence(
      [10, -10, 7, -7, 3, 0].map((x) => Animated.timing(sacudida, { toValue: x, duration: 50, useNativeDriver: true }))
    ).start();
  };

  const fallar = (mensaje: string) => {
    vibrar.error();
    setErrorLogin(mensaje);
    setPin('');
    sacudir();
  };

  const ingresar = async (pinIngresado: string) => {
    if (!sede || pinIngresado.length < PIN_MIN || cargandoLogin) return;
    setCargandoLogin(true);
    setErrorLogin(null);
    try {
      const empleado = await loginSoloPin(pinIngresado);
      // Roles que no usan esta app (el backend igual los frena al operar).
      if (empleado.rol === 'faia_viewer') {
        fallar('Este usuario es solo para ver fotos FAIA -- entra desde el panel en la computadora.');
        return;
      }
      if (empleado.rol === 'punto_venta') {
        fallar('Este usuario ya no usa la app -- el mostrador trabaja desde el panel web.');
        return;
      }
      vibrar.exito();
      // La sede es la del celular, no la de la ficha de la persona.
      onLogin(empleado, sede);
    } catch (err) {
      fallar(mensajeError(err, 'login'));
    } finally {
      setCargandoLogin(false);
    }
  };

  const cambiarPin = (texto: string) => {
    if (cargandoLogin) return;
    const nuevo = texto.replace(/[^0-9]/g, '').slice(0, PIN_MAX);
    setPin(nuevo);
    setErrorLogin(null);
    if (nuevo.length === PIN_MAX) ingresar(nuevo);
  };

  const verPin = sede !== null && !eligiendoSede;

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <EvitarTeclado>
        <ScrollView
          style={styles.scrollView}
          contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 16 }]}
          keyboardShouldPersistTaps="handled"
        >
          {encabezado}

          <View style={styles.cuerpo}>
            {verPin ? (
              <Vidrio style={styles.tarjeta}>
                {sedes.length > 1 ? (
                  <Pressable
                    onPress={() => setEligiendoSede(true)}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={`Sede ${sede.nombre}. Cambiar sede`}
                    style={styles.pastillaSede}
                  >
                    <Ionicons name="location" size={14} color={MARCA.oro} />
                    <Text style={styles.pastillaSedeTexto} numberOfLines={1}>
                      Sede: {sede.nombre} · <Text style={styles.cambiar}>Cambiar</Text>
                    </Text>
                  </Pressable>
                ) : (
                  <View style={styles.pastillaSede}>
                    <Ionicons name="location" size={14} color={MARCA.oro} />
                    <Text style={styles.pastillaSedeTexto} numberOfLines={1}>
                      Sede: {sede.nombre}
                    </Text>
                  </View>
                )}

                <Text style={styles.etiquetaPin}>Ingresa tu PIN</Text>

                <Animated.View style={{ transform: [{ translateX: sacudida }] }}>
                  <TextInput
                    value={pin}
                    onChangeText={cambiarPin}
                    keyboardType="number-pad"
                    secureTextEntry
                    maxLength={PIN_MAX}
                    autoFocus
                    editable={!cargandoLogin}
                    placeholder="• • • •"
                    placeholderTextColor={NEUTRAL_500}
                    style={[styles.input, errorLogin && styles.inputError]}
                    onSubmitEditing={() => ingresar(pin)}
                    accessibilityLabel="PIN"
                  />
                </Animated.View>

                {errorLogin ? (
                  <Text style={styles.error} accessibilityLiveRegion="polite">
                    {errorLogin}
                  </Text>
                ) : null}

                <BotonDegradado
                  texto="Ingresar"
                  onPress={() => ingresar(pin)}
                  deshabilitado={pin.length < PIN_MIN}
                  cargando={cargandoLogin}
                />
              </Vidrio>
            ) : cargandoSedes ? (
              <Vidrio style={styles.tarjeta}>
                <ActivityIndicator color={MARCA.oro} style={styles.spinner} />
              </Vidrio>
            ) : errorSedes ? (
              <Vidrio style={styles.tarjeta}>
                <Text style={styles.error}>{errorSedes}</Text>
                <Pressable onPress={cargarSedes} style={styles.botonReintentar} accessibilityRole="button">
                  <Text style={styles.botonReintentarTexto}>Reintentar</Text>
                </Pressable>
              </Vidrio>
            ) : eligiendoSede ? (
              <Vidrio style={styles.tarjeta}>
                <Text style={styles.titulo} accessibilityRole="header">
                  Elige la sede
                </Text>
                <View style={styles.listaSedes}>
                  {sedes.map((s) => (
                    <Presionable
                      key={s.id}
                      onPress={() => elegirSede(s)}
                      accessibilityRole="button"
                      estilo={[styles.filaSede, sede?.id === s.id && styles.filaSedeActiva]}
                    >
                      <View style={styles.filaSedeIcono}>
                        <Ionicons name="business" size={18} color={MARCA.oro} />
                      </View>
                      <Text style={styles.filaSedeTexto} numberOfLines={1}>
                        {s.nombre}
                      </Text>
                      <Ionicons name="chevron-forward" size={18} color={NEUTRAL_500} />
                    </Presionable>
                  ))}
                </View>
              </Vidrio>
            ) : null}

            {accionExtra ? (
              <View style={styles.pie}>
                <Pressable
                  onPress={accionExtra.onPress}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.botonAccionExtra, pressed && { opacity: 0.7 }]}
                >
                  <Ionicons name={accionExtra.icono} size={16} color={NEUTRAL_400} />
                  <Text style={styles.botonAccionExtraTexto}>{accionExtra.texto}</Text>
                </Pressable>
              </View>
            ) : null}
          </View>
        </ScrollView>
      </EvitarTeclado>
    </View>
  );
}

const SUPERFICIE = 'rgba(255,255,255,0.06)';
const BORDE_SUPERFICIE = 'rgba(255,255,255,0.10)';

const styles = StyleSheet.create({
  // Transparente: el fondo lo pone PantallaEntrada.
  container: { flex: 1 },
  scrollView: { flex: 1 },
  scroll: { flexGrow: 1, paddingHorizontal: 18, paddingTop: 8, gap: 22 },
  cuerpo: { flexGrow: 1, gap: 16 },

  tarjeta: { borderRadius: 28, padding: 22, gap: 18 },
  titulo: { color: TEXTO_PRIMARIO, fontSize: 22, fontFamily: FUENTE_DISPLAY, lineHeight: 28 },
  spinner: { marginVertical: 8 },

  pastillaSede: {
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    maxWidth: '100%',
    backgroundColor: SUPERFICIE,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  pastillaSedeTexto: { flexShrink: 1, color: NEUTRAL_400, fontSize: 13.5, fontFamily: FUENTE_BODY_SEMI },
  cambiar: { color: MARCA.oro, textDecorationLine: 'underline' },

  etiquetaPin: {
    color: NEUTRAL_400,
    fontSize: 12.5,
    fontFamily: FUENTE_BODY_SEMI,
    textAlign: 'center',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },
  input: {
    width: '100%',
    backgroundColor: 'rgba(8,12,20,0.5)',
    borderWidth: 1,
    borderColor: BORDE_SUPERFICIE,
    borderRadius: 18,
    paddingVertical: 17,
    fontSize: 26,
    letterSpacing: 10,
    textAlign: 'center',
    color: TEXTO_PRIMARIO,
    fontFamily: FUENTE_DISPLAY_SEMI,
  },
  inputError: { borderColor: '#f87171' },
  error: { color: '#fca5a5', fontSize: 14, fontFamily: FUENTE_BODY_SEMI, textAlign: 'center' },

  botonReintentar: {
    alignSelf: 'center',
    minHeight: 44,
    justifyContent: 'center',
    backgroundColor: SUPERFICIE,
    borderWidth: 1,
    borderColor: BORDE_SUPERFICIE,
    borderRadius: 14,
    paddingHorizontal: 18,
  },
  botonReintentarTexto: { color: TEXTO_PRIMARIO, fontFamily: FUENTE_BODY_SEMI, fontSize: 14 },

  listaSedes: { gap: 8 },
  filaSede: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    borderRadius: 16,
    backgroundColor: SUPERFICIE,
    borderWidth: 1,
    borderColor: BORDE_SUPERFICIE,
  },
  filaSedeActiva: { borderColor: MARCA.oro },
  filaSedeIcono: {
    width: 36,
    height: 36,
    borderRadius: 11,
    backgroundColor: 'rgba(245,197,66,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  filaSedeTexto: { flex: 1, color: TEXTO_PRIMARIO, fontSize: 16, fontFamily: FUENTE_BODY_SEMI },

  pie: { marginTop: 'auto', paddingTop: 4 },
  botonAccionExtra: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  botonAccionExtraTexto: { color: NEUTRAL_400, fontSize: 14, fontFamily: FUENTE_BODY_SEMI },
});
