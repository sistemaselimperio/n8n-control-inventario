import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Animated, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';

import { fetchSedes, loginSoloPin, type Empleado, type Sede } from './api';
import EvitarTeclado from './EvitarTeclado';
import { mensajeError } from './errorMessages';
import { Presionable, estiloEntrada, useReducirMovimiento } from './PantallaInicio';
import { BotonDegradado, DEGRADADO_ACENTO, MARCA, Vidrio, vibrar } from './vidrio';
import { FUENTE_BODY, FUENTE_BODY_BOLD, FUENTE_BODY_SEMI, FUENTE_DISPLAY, NEUTRAL_400, TEXTO_PRIMARIO } from './tema';

// Login del bodeguero solo con PIN (ver POST /auth/pin/solo en el backend):
// no se elige persona, el servidor la identifica por su PIN (unico entre
// personal activo). El celular es compartido por varios bodegueros, asi que lo
// unico que se recuerda es la SEDE del celular (ver recuerdoLogin.ts):
//   - con sede recordada (y que aun exista) se abre directo el PIN, con una
//     pastilla de la sede que permite cambiarla;
//   - con una sola sede se elige sola;
//   - si no hay sede se elige primero y despues se pide el PIN.
//
// El PIN se escribe con el teclado numerico del telefono: un campo invisible
// encima de los 6 puntos recibe los digitos (tocar los puntos vuelve a abrir
// el teclado) y los puntos muestran cuantos van. Con 6 digitos entra solo;
// con 4 o 5 se toca "Ingresar".
// PantallaLogin.tsx (elegir lugar + persona + PIN) queda para otros usos.

const PIN_MIN = 4;
const PIN_MAX = 6;
// El indicador de carga solo aparece si la respuesta tarda mas que esto (con
// la cache de cache.ts la lista de sedes suele responder al instante).
const ESPERA_INDICADOR_MS = 200;
// Hasta este numero de sedes se muestran como tarjetas en dos columnas; con
// mas, como lista de filas (entran mas en pantalla).
const MAX_TARJETAS_SEDE = 4;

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

  // Cada vista (sede / PIN) entra con un fundido que sube un poco.
  const aparicion = useRef(new Animated.Value(0)).current;
  const verPin = sede !== null && !eligiendoSede;
  useEffect(() => {
    if (reducirMovimiento) {
      aparicion.setValue(1);
      return;
    }
    aparicion.setValue(0);
    Animated.spring(aparicion, { toValue: 1, damping: 18, stiffness: 140, mass: 0.9, useNativeDriver: true }).start();
  }, [verPin, eligiendoSede, reducirMovimiento, aparicion]);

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

  const pie = accionExtra ? (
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
  ) : null;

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

        <Animated.View style={[styles.cuerpo, estiloEntrada(aparicion)]}>
          {verPin ? (
            <VistaPin
              sede={sede}
              puedeCambiarSede={sedes.length > 1}
              onCambiarSede={() => {
                vibrar.seleccion();
                setEligiendoSede(true);
              }}
              pin={pin}
              error={errorLogin}
              cargando={cargandoLogin}
              sacudida={sacudida}
              onCambiarPin={cambiarPin}
              onIngresar={() => ingresar(pin)}
            />
          ) : cargandoSedes ? (
            <Vidrio style={styles.tarjeta}>
              <ActivityIndicator color={MARCA.oro} style={styles.spinner} />
            </Vidrio>
          ) : errorSedes ? (
            <Vidrio style={[styles.tarjeta, styles.tarjetaError]}>
              <Ionicons name="cloud-offline-outline" size={28} color="#fca5a5" />
              <Text style={styles.error}>{errorSedes}</Text>
              <Pressable
                onPress={cargarSedes}
                accessibilityRole="button"
                style={({ pressed }) => [styles.botonReintentar, pressed && { opacity: 0.7 }]}
              >
                <Ionicons name="refresh" size={16} color={TEXTO_PRIMARIO} />
                <Text style={styles.botonReintentarTexto}>Reintentar</Text>
              </Pressable>
            </Vidrio>
          ) : eligiendoSede ? (
            <VistaSedes
              sedes={sedes}
              sedeActual={sede}
              onElegir={elegirSede}
              onCancelar={sede ? () => setEligiendoSede(false) : undefined}
            />
          ) : null}

          {pie}
        </Animated.View>
      </ScrollView>
      </EvitarTeclado>
    </View>
  );
}

// ---------------------------------------------------------------------------
// Elegir sede: tarjetas grandes en dos columnas (o filas si son muchas). La
// sede actual se llena con el degradado dorado y lleva un check.
function VistaSedes({
  sedes,
  sedeActual,
  onElegir,
  onCancelar,
}: {
  sedes: Sede[];
  sedeActual: Sede | null;
  onElegir: (sede: Sede) => void;
  onCancelar?: () => void;
}) {
  const enLista = sedes.length > MAX_TARJETAS_SEDE;

  return (
    <Vidrio style={styles.tarjeta}>
      <View style={styles.cabeceraSedes}>
        <View style={styles.iconoCabecera}>
          <Ionicons name="location" size={20} color={MARCA.tinta} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.titulo} accessibilityRole="header">
            ¿En qué sede estás?
          </Text>
          <Text style={styles.subtitulo}>Queda guardada en este celular.</Text>
        </View>
      </View>

      <View style={enLista ? styles.listaSedes : styles.rejillaSedes} accessibilityRole="radiogroup">
        {sedes.map((s) => {
          const activa = sedeActual?.id === s.id;
          return (
            <Presionable
              key={s.id}
              onPress={() => onElegir(s)}
              accessibilityRole="radio"
              accessibilityState={{ checked: activa }}
              accessibilityLabel={`Sede ${s.nombre}`}
              estiloContenedor={enLista ? undefined : styles.celdaSede}
              estilo={[enLista ? styles.filaSede : styles.tarjetaSede, activa && styles.sedeActiva]}
            >
              {activa ? (
                <LinearGradient
                  colors={DEGRADADO_ACENTO}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 1, y: 1 }}
                  style={StyleSheet.absoluteFill}
                />
              ) : null}
              <View style={[styles.iconoSede, activa && styles.iconoSedeActiva]}>
                <Ionicons name="business" size={enLista ? 18 : 22} color={MARCA.oro} />
              </View>
              <Text
                style={[enLista ? styles.filaSedeTexto : styles.tarjetaSedeTexto, activa && styles.sedeTextoActiva]}
                numberOfLines={2}
              >
                {s.nombre}
              </Text>
              {activa ? (
                <Ionicons
                  name="checkmark-circle"
                  size={20}
                  color={MARCA.tinta}
                  style={enLista ? undefined : styles.checkTarjeta}
                  importantForAccessibility="no"
                />
              ) : enLista ? (
                <Ionicons name="chevron-forward" size={18} color={NEUTRAL_400} importantForAccessibility="no" />
              ) : null}
            </Presionable>
          );
        })}
      </View>

      {onCancelar ? (
        <Pressable
          onPress={onCancelar}
          accessibilityRole="button"
          hitSlop={8}
          style={({ pressed }) => [styles.botonSecundario, pressed && { opacity: 0.7 }]}
        >
          <Ionicons name="arrow-back" size={16} color={NEUTRAL_400} />
          <Text style={styles.botonSecundarioTexto}>Volver al PIN</Text>
        </Pressable>
      ) : null}
    </Vidrio>
  );
}

// ---------------------------------------------------------------------------
// PIN: pastilla de la sede, titulo y 6 puntos. Encima de los puntos hay un
// campo invisible con el teclado numerico del telefono: tocar los puntos lo
// vuelve a abrir si se cerro.
function VistaPin({
  sede,
  puedeCambiarSede,
  onCambiarSede,
  pin,
  error,
  cargando,
  sacudida,
  onCambiarPin,
  onIngresar,
}: {
  sede: Sede;
  puedeCambiarSede: boolean;
  onCambiarSede: () => void;
  pin: string;
  error: string | null;
  cargando: boolean;
  sacudida: Animated.Value;
  onCambiarPin: (texto: string) => void;
  onIngresar: () => void;
}) {
  const campo = useRef<TextInput>(null);

  const contenidoSede = (
    <>
      <Ionicons name="location" size={15} color={MARCA.oro} />
      <Text style={styles.pastillaSedeTexto} numberOfLines={1}>
        {sede.nombre}
      </Text>
      {puedeCambiarSede ? (
        <View style={styles.pastillaCambiar}>
          <Ionicons name="swap-horizontal" size={13} color={MARCA.tinta} />
          <Text style={styles.pastillaCambiarTexto}>Cambiar</Text>
        </View>
      ) : null}
    </>
  );

  return (
    <Vidrio style={[styles.tarjeta, styles.tarjetaPin]}>
      {puedeCambiarSede ? (
        <Pressable
          onPress={onCambiarSede}
          hitSlop={6}
          accessibilityRole="button"
          accessibilityLabel={`Sede ${sede.nombre}. Cambiar sede`}
          style={({ pressed }) => [styles.pastillaSede, pressed && { opacity: 0.75 }]}
        >
          {contenidoSede}
        </Pressable>
      ) : (
        <View style={styles.pastillaSede} accessibilityLabel={`Sede ${sede.nombre}`}>
          {contenidoSede}
        </View>
      )}

      <View style={styles.cabeceraPin}>
        <Text style={styles.tituloPin} accessibilityRole="header">
          Ingresa tu PIN
        </Text>
        <Text style={styles.subtitulo}>Tu PIN te identifica, no hace falta elegir tu nombre.</Text>
      </View>

      {/* Zona de los puntos: el campo real va encima, transparente, asi que
          tocar en cualquier punto abre el teclado numerico del telefono. */}
      <Animated.View style={[styles.zonaPuntos, error !== null && styles.zonaPuntosError, { transform: [{ translateX: sacudida }] }]}>
        <View style={styles.puntos} importantForAccessibility="no-hide-descendants">
          {Array.from({ length: PIN_MAX }, (_, i) => {
            const lleno = i < pin.length;
            return (
              <View
                key={i}
                style={[
                  styles.punto,
                  // Los dos ultimos son opcionales (PIN de 4 a 6 digitos).
                  i >= PIN_MIN && !lleno && styles.puntoOpcional,
                  lleno && styles.puntoLleno,
                  error !== null && styles.puntoError,
                ]}
              />
            );
          })}
        </View>
        <TextInput
          ref={campo}
          value={pin}
          onChangeText={onCambiarPin}
          keyboardType="number-pad"
          secureTextEntry
          maxLength={PIN_MAX}
          autoFocus
          caretHidden
          contextMenuHidden
          editable={!cargando}
          onSubmitEditing={onIngresar}
          accessibilityLabel={`PIN, ${pin.length} de ${PIN_MAX} dígitos escritos`}
          style={styles.campoInvisible}
        />
      </Animated.View>

      <View style={styles.zonaMensaje}>
        {cargando ? (
          <View style={styles.filaCargando}>
            <ActivityIndicator color={MARCA.oro} size="small" />
            <Text style={styles.cargandoTexto}>Verificando…</Text>
          </View>
        ) : error ? (
          <Text style={styles.error} accessibilityLiveRegion="polite">
            {error}
          </Text>
        ) : (
          <Text style={styles.pista}>Toca los puntos si no ves el teclado</Text>
        )}
      </View>

      <BotonDegradado
        texto="Ingresar"
        onPress={onIngresar}
        deshabilitado={pin.length < PIN_MIN}
        cargando={cargando}
      />
    </Vidrio>
  );
}

const SUPERFICIE = 'rgba(255,255,255,0.07)';
const BORDE_SUPERFICIE = 'rgba(255,255,255,0.12)';

const styles = StyleSheet.create({
  // Transparente: el fondo lo pone PantallaEntrada.
  container: { flex: 1 },
  scrollView: { flex: 1 },
  scroll: { flexGrow: 1, paddingHorizontal: 18, paddingTop: 8, gap: 18 },
  cuerpo: { flexGrow: 1, gap: 14 },

  tarjeta: { borderRadius: 28, padding: 20, gap: 18 },
  tarjetaPin: { gap: 16, paddingTop: 16 },
  tarjetaError: { alignItems: 'center' },
  spinner: { marginVertical: 12 },

  titulo: { color: TEXTO_PRIMARIO, fontSize: 21, fontFamily: FUENTE_DISPLAY, lineHeight: 26 },
  subtitulo: { color: NEUTRAL_400, fontSize: 13.5, fontFamily: FUENTE_BODY, lineHeight: 19 },

  // --- Sedes ---
  cabeceraSedes: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  iconoCabecera: {
    width: 40,
    height: 40,
    borderRadius: 13,
    backgroundColor: MARCA.oro,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rejillaSedes: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  // Dos columnas: cada celda ocupa la mitad menos el espacio entre ellas.
  celdaSede: { width: '48%', flexGrow: 1 },
  tarjetaSede: {
    minHeight: 112,
    padding: 14,
    gap: 10,
    borderRadius: 20,
    overflow: 'hidden',
    justifyContent: 'space-between',
    backgroundColor: SUPERFICIE,
    borderWidth: 1,
    borderColor: BORDE_SUPERFICIE,
  },
  tarjetaSedeTexto: { color: TEXTO_PRIMARIO, fontSize: 16, fontFamily: FUENTE_BODY_BOLD, lineHeight: 21 },
  checkTarjeta: { position: 'absolute', top: 12, right: 12 },
  listaSedes: { gap: 8 },
  filaSede: {
    minHeight: 58,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: SUPERFICIE,
    borderWidth: 1,
    borderColor: BORDE_SUPERFICIE,
  },
  filaSedeTexto: { flex: 1, color: TEXTO_PRIMARIO, fontSize: 16, fontFamily: FUENTE_BODY_SEMI },
  sedeActiva: { borderColor: 'rgba(255,255,255,0.3)' },
  // Sobre el dorado el blanco no se lee.
  sedeTextoActiva: { color: MARCA.tinta },
  iconoSede: {
    width: 40,
    height: 40,
    borderRadius: 13,
    backgroundColor: 'rgba(245,197,66,0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconoSedeActiva: { backgroundColor: MARCA.tinta },
  botonSecundario: {
    alignSelf: 'center',
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
  },
  botonSecundarioTexto: { color: NEUTRAL_400, fontSize: 14, fontFamily: FUENTE_BODY_SEMI },

  // --- PIN ---
  pastillaSede: {
    alignSelf: 'center',
    maxWidth: '100%',
    minHeight: 40,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingLeft: 14,
    paddingRight: 5,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: SUPERFICIE,
    borderWidth: 1,
    borderColor: BORDE_SUPERFICIE,
  },
  pastillaSedeTexto: { flexShrink: 1, color: TEXTO_PRIMARIO, fontSize: 14, fontFamily: FUENTE_BODY_SEMI, paddingRight: 9 },
  pastillaCambiar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: MARCA.oro,
  },
  pastillaCambiarTexto: { color: MARCA.tinta, fontSize: 12.5, fontFamily: FUENTE_BODY_BOLD },

  cabeceraPin: { alignItems: 'center', gap: 4 },
  tituloPin: { color: TEXTO_PRIMARIO, fontSize: 24, fontFamily: FUENTE_DISPLAY, textAlign: 'center' },

  puntos: { flexDirection: 'row', justifyContent: 'center', gap: 14, paddingVertical: 4 },
  punto: {
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.55)',
  },
  // Opcionales (digitos 5 y 6): mas tenues para que se note que el PIN puede ser de 4.
  puntoOpcional: { borderColor: 'rgba(255,255,255,0.22)', transform: [{ scale: 0.8 }] },
  puntoLleno: { backgroundColor: MARCA.oro, borderColor: MARCA.oro },
  puntoError: { borderColor: '#f87171' },

  // Alto fijo: el mensaje aparece y desaparece sin mover el teclado.
  zonaMensaje: { minHeight: 22, justifyContent: 'center' },
  filaCargando: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  cargandoTexto: { color: NEUTRAL_400, fontSize: 14, fontFamily: FUENTE_BODY_SEMI },
  error: { color: '#fca5a5', fontSize: 14, fontFamily: FUENTE_BODY_SEMI, textAlign: 'center' },

  zonaPuntos: {
    minHeight: 64,
    justifyContent: 'center',
    borderRadius: 20,
    backgroundColor: 'rgba(8,12,20,0.4)',
    borderWidth: 1,
    borderColor: BORDE_SUPERFICIE,
  },
  zonaPuntosError: { borderColor: 'rgba(248,113,113,0.6)' },
  // Campo real encima de los puntos: invisible pero tocable.
  campoInvisible: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, opacity: 0.02, color: 'transparent' },
  pista: { color: NEUTRAL_400, fontSize: 13, fontFamily: FUENTE_BODY, textAlign: 'center' },

  botonReintentar: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: SUPERFICIE,
    borderWidth: 1,
    borderColor: BORDE_SUPERFICIE,
    borderRadius: 14,
    paddingHorizontal: 18,
  },
  botonReintentarTexto: { color: TEXTO_PRIMARIO, fontFamily: FUENTE_BODY_SEMI, fontSize: 14 },

  pie: { marginTop: 'auto', paddingTop: 2 },
  botonAccionExtra: { minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  botonAccionExtraTexto: { color: NEUTRAL_400, fontSize: 14, fontFamily: FUENTE_BODY_SEMI },
});
