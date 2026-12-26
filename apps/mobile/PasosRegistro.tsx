// Piezas compartidas del flujo de registro (Captura -> Confirmando ->
// Resultado): encabezado con titulo y quien/donde, los 3 pasos del registro y
// el boton principal dorado. Todo estatico, sin animaciones (celulares de
// gama baja).
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';

import { useEntrega } from './EntregaContext';
import {
  ACENTO,
  FUENTE_BODY_SEMI,
  FUENTE_DISPLAY,
  NEUTRAL_400,
  NEUTRAL_500,
  NEUTRAL_700,
  TEXTO_PRIMARIO,
  TEXTO_SOBRE_ACENTO,
} from './tema';
import { DEGRADADO_ACENTO } from './vidrio';

const VERDE = '#3d8e33';

// Titulo de la pantalla + seccion y sede de la sesion. Salir vive en Inicio;
// aca solo hay "volver" cuando la pantalla lo necesita.
export function EncabezadoRegistro({
  titulo,
  onVolver,
  volverDeshabilitado = false,
}: {
  titulo: string;
  onVolver?: () => void;
  volverDeshabilitado?: boolean;
}) {
  const { empleado, sede } = useEntrega();
  return (
    <View style={estilos.encabezado}>
      <View style={estilos.filaTitulo}>
        {onVolver ? (
          <Pressable
            onPress={onVolver}
            disabled={volverDeshabilitado}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Volver"
            style={({ pressed }) => [estilos.volver, pressed && { opacity: 0.7 }]}
          >
            <Ionicons name="chevron-back" size={24} color={volverDeshabilitado ? NEUTRAL_500 : TEXTO_PRIMARIO} />
          </Pressable>
        ) : null}
        <Text style={estilos.titulo} accessibilityRole="header" numberOfLines={2}>
          {titulo}
        </Text>
      </View>
      {empleado && sede ? (
        <View style={estilos.identidad}>
          <Ionicons name="location" size={14} color={ACENTO} />
          <Text style={estilos.identidadTexto} numberOfLines={1}>
            {empleado.nombre} · {sede.nombre}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

const PASOS = [
  { n: 1, texto: 'Foto' },
  { n: 2, texto: 'Cantidades' },
  { n: 3, texto: 'Listo' },
] as const;

// Los pasos anteriores al actual salen hechos (verde); el actual en dorado,
// o en verde si `actualHecho`.
export function PasosRegistro({ actual, actualHecho = false }: { actual: 1 | 2 | 3; actualHecho?: boolean }) {
  return (
    <View
      style={estilos.pasos}
      accessibilityLabel={`Paso ${actual} de 3: ${PASOS[actual - 1].texto}${actualHecho ? ', listo' : ''}`}
    >
      {PASOS.map((paso, i) => {
        const esActual = paso.n === actual;
        const hecho = paso.n < actual || (esActual && actualHecho);
        return (
          <View key={paso.n} style={[estilos.paso, i > 0 && estilos.pasoConLinea]}>
            {i > 0 ? <View style={[estilos.pasoLinea, paso.n <= actual && estilos.pasoLineaHecha]} /> : null}
            <View
              style={[
                estilos.pasoNumero,
                esActual && estilos.pasoNumeroActual,
                hecho && estilos.pasoNumeroHecho,
              ]}
            >
              {hecho ? (
                <Ionicons name="checkmark" size={14} color="#fff" />
              ) : (
                <Text style={[estilos.pasoNumeroTexto, esActual && estilos.pasoNumeroTextoActual]}>{paso.n}</Text>
              )}
            </View>
            <Text style={[estilos.pasoTexto, (esActual || hecho) && estilos.pasoTextoActual]}>{paso.texto}</Text>
          </View>
        );
      })}
    </View>
  );
}

// Accion principal de cada paso: dorado con degradado, icono en disco oscuro
// y una linea que dice que pasa al tocarlo.
export function BotonPrincipalRegistro({
  icono,
  texto,
  subtexto,
  onPress,
  deshabilitado = false,
  cargando = false,
}: {
  icono: keyof typeof Ionicons.glyphMap;
  texto: string;
  subtexto?: string;
  onPress: () => void;
  deshabilitado?: boolean;
  cargando?: boolean;
}) {
  return (
    <Pressable
      disabled={deshabilitado}
      accessibilityRole="button"
      accessibilityState={{ disabled: deshabilitado, busy: cargando }}
      onPress={onPress}
      style={({ pressed }) => [
        estilos.boton,
        deshabilitado && estilos.botonApagado,
        pressed && !deshabilitado && estilos.botonPresionado,
      ]}
    >
      <LinearGradient
        colors={DEGRADADO_ACENTO}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      <View style={estilos.disco}>
        {cargando ? <ActivityIndicator color={ACENTO} size="small" /> : <Ionicons name={icono} size={20} color={ACENTO} />}
      </View>
      <View style={{ flex: 1 }}>
        <Text style={estilos.botonTexto}>{texto}</Text>
        {subtexto ? <Text style={estilos.botonSub}>{subtexto}</Text> : null}
      </View>
      {!cargando ? <Ionicons name="arrow-forward" size={22} color={TEXTO_SOBRE_ACENTO} /> : null}
    </Pressable>
  );
}

const estilos = StyleSheet.create({
  encabezado: { gap: 6 },
  filaTitulo: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  volver: {
    width: 44,
    height: 44,
    marginLeft: -10,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 22,
  },
  titulo: { flexShrink: 1, color: TEXTO_PRIMARIO, fontSize: 26, fontFamily: FUENTE_DISPLAY, lineHeight: 31 },
  identidad: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  identidadTexto: { flexShrink: 1, color: 'rgba(245,243,239,0.75)', fontSize: 14, fontFamily: FUENTE_BODY_SEMI },

  pasos: { flexDirection: 'row', alignItems: 'center' },
  paso: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  // Pasos 2 y 3 crecen: la linea que los une rellena el espacio parejo.
  pasoConLinea: { flex: 1 },
  pasoLinea: { flex: 1, height: 1.5, backgroundColor: NEUTRAL_700, marginHorizontal: 6 },
  pasoLineaHecha: { backgroundColor: VERDE },
  pasoNumero: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: NEUTRAL_700,
  },
  pasoNumeroActual: { borderColor: ACENTO, backgroundColor: 'rgba(245,197,66,0.14)' },
  pasoNumeroHecho: { borderColor: VERDE, backgroundColor: VERDE },
  pasoNumeroTexto: { color: NEUTRAL_400, fontSize: 12.5, fontFamily: FUENTE_BODY_SEMI },
  pasoNumeroTextoActual: { color: ACENTO },
  pasoTexto: { flexShrink: 1, color: NEUTRAL_400, fontSize: 13.5, fontFamily: FUENTE_BODY_SEMI },
  pasoTextoActual: { color: TEXTO_PRIMARIO },

  boton: {
    minHeight: 72,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 16,
    borderRadius: 20,
    overflow: 'hidden',
  },
  botonApagado: { opacity: 0.45 },
  botonPresionado: { opacity: 0.85 },
  disco: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: TEXTO_SOBRE_ACENTO,
  },
  botonTexto: { color: TEXTO_SOBRE_ACENTO, fontSize: 19, fontFamily: FUENTE_DISPLAY, lineHeight: 24 },
  botonSub: { color: 'rgba(11,29,69,0.75)', fontSize: 13, fontFamily: FUENTE_BODY_SEMI },
});
