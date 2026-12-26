// Pantalla final del flujo (procesada / pendiente de revision / error).
// `mensaje` llega por route.params -- unico caso de traspaso puntual entre
// pantallas via parametro de ruta en vez de contexto (ver EntregaContext.tsx):
// se arma en Captura/Buscar/Confirmando justo antes de navegar aca, no es
// estado compartido en vivo despues de la transicion.
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';

import { useEntrega } from './EntregaContext';
import { BotonPrincipalRegistro, EncabezadoRegistro, PasosRegistro } from './PasosRegistro';
import { ESTADO_INFO, FUENTE_BODY, FUENTE_DISPLAY, NEUTRAL_700, NEUTRAL_850, styles, TEXTO_PRIMARIO } from './tema';
import type { DespachosStackParamList } from './Navegacion';

type Props = NativeStackScreenProps<DespachosStackParamList, 'Resultado'>;

export default function PantallaResultado({ route }: Props) {
  const { mensaje } = route.params;
  const { estadoFinal, reiniciar, flujo } = useEntrega();
  const esRemision = flujo === 'remision';

  const info = estadoFinal ? ESTADO_INFO[estadoFinal] : null;
  const titulo =
    estadoFinal === 'procesada'
      ? esRemision
        ? 'Remisión registrada'
        : 'Despacho registrado'
      : estadoFinal === 'pendiente_revision'
        ? 'Quedó en revisión'
        : estadoFinal === 'error'
          ? 'No se pudo registrar'
          : 'Registro terminado';

  // Sin borde inferior: la barra de tabs ya suma ese inset (si no, queda
  // doble con los 3 botones de Android).
  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <EncabezadoRegistro titulo={esRemision ? 'Registrar remisión' : 'Registrar despacho'} />
        <PasosRegistro actual={3} actualHecho={estadoFinal !== 'error'} />

        {/* Resultado grande y quieto: color e icono dicen el estado de un
            vistazo; el mensaje explica que paso. */}
        <View style={estilos.tarjeta} accessibilityLiveRegion="polite">
          {info ? (
            <View style={[estilos.circulo, { backgroundColor: info.fondo }]}>
              <Ionicons name={info.icono} size={44} color={info.color} />
            </View>
          ) : null}
          <Text style={[estilos.titulo, info && { color: info.color }]} accessibilityRole="header">
            {titulo}
          </Text>
          {mensaje ? <Text style={estilos.mensaje}>{mensaje}</Text> : null}
        </View>

        <BotonPrincipalRegistro
          icono="camera"
          texto={estadoFinal === 'error' ? 'Intentar de nuevo' : esRemision ? 'Registrar otra' : 'Registrar otro'}
          subtexto="Vuelve a la cámara"
          onPress={reiniciar}
        />
      </ScrollView>
    </SafeAreaView>
  );
}

const estilos = StyleSheet.create({
  tarjeta: {
    alignItems: 'center',
    gap: 12,
    paddingVertical: 32,
    paddingHorizontal: 22,
    borderRadius: 22,
    backgroundColor: NEUTRAL_850,
    borderWidth: 1,
    borderColor: NEUTRAL_700,
  },
  circulo: { width: 88, height: 88, borderRadius: 44, alignItems: 'center', justifyContent: 'center' },
  titulo: { color: TEXTO_PRIMARIO, fontSize: 24, fontFamily: FUENTE_DISPLAY, textAlign: 'center', lineHeight: 29 },
  mensaje: {
    color: 'rgba(245,243,239,0.8)',
    fontSize: 15,
    fontFamily: FUENTE_BODY,
    textAlign: 'center',
    lineHeight: 22,
  },
});
