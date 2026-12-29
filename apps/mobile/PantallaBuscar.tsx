// Consulta directa por codigo de factura, sin pasar por una foto -- el
// documento ya existe por definicion, asi que reusa la misma pantalla de
// confirmacion de items que el flujo de re-escaneo.
import { useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';

import { buscarEntrega } from './api';
import EvitarTeclado from './EvitarTeclado';
import { mensajeError } from './errorMessages';
import { HeaderEntrega, useEntrega } from './EntregaContext';
import SelectorTipoNumero, { tiposPorFlujo } from './SelectorTipoNumero';
import {
  ACENTO,
  ContenidoBoton,
  NEUTRAL_400,
  NEUTRAL_700,
  styles,
  TEXTO_PRIMARIO,
  TEXTO_SOBRE_ACENTO,
} from './tema';
import type { DespachosStackParamList } from './Navegacion';

type Props = NativeStackScreenProps<DespachosStackParamList, 'Buscar'>;

export default function PantallaBuscar({ navigation }: Props) {
  const {
    flujo,
    cargando,
    setCargando,
    sede,
    setEntregaId,
    setDocumentoIdentificado,
    setSituacion,
    setEstadoFinal,
    setItems,
    setEvidenciaActual,
    setFirmaUrlConsultada,
    setEsFaia,
    setNotaGeneral,
    setNotaGeneralOriginal,
    setNecesitaTrasladoConfirmar,
    reiniciar,
  } = useEntrega();

  // Consulta por codigo de factura, sin pasar por una foto. string y no la
  // union de TIPOS_DOCUMENTO: en la practica el tipo real no siempre es uno
  // de esos 7 -- son la sugerencia rapida, no el limite (ver chip "+ Otro").
  const esRemision = flujo === 'remision';
  const tiposVisibles = tiposPorFlujo(esRemision);
  const [tipoBusqueda, setTipoBusqueda] = useState<string>(esRemision ? 'RM3' : 'FEI');
  const [tipoBusquedaCustom, setTipoBusquedaCustom] = useState(false);
  const [indicativoBusqueda, setIndicativoBusqueda] = useState('');
  const [mensaje, setMensaje] = useState('');

  const buscarFactura = async (tipoDoc: string = tipoBusqueda, indicativoDoc: string = indicativoBusqueda) => {
    const indicativo = indicativoDoc.trim();
    if (!indicativo) return;
    setCargando(true);
    setMensaje('Buscando...');

    try {
      const resultado = await buscarEntrega(tipoDoc, indicativo, sede?.id ?? '');
      setEntregaId(resultado.id);
      setDocumentoIdentificado({ tipo: resultado.tipo, indicativo_numero: resultado.indicativo_numero });
      // GET /entregas/buscar siempre fuerza situacion "actualizable" del
      // lado del backend -- nunca devuelve necesita_traslado (esa situacion
      // solo sale de procesarEntrega), pero el tipo es compartido entre los
      // dos endpoints.
      setSituacion(resultado.situacion === 'necesita_traslado' ? 'actualizable' : resultado.situacion);
      // Aviso temprano (ver ResultadoEnvio.requiere_traslado) -- si el
      // documento pertenece a otra sede, Confirmando ya abre con la tarjeta
      // "Traslado requerido" puesta, en vez de que el bodeguero cargue
      // cantidades para nada.
      setNecesitaTrasladoConfirmar(
        resultado.requiere_traslado
          ? { tipo: resultado.tipo, indicativo_numero: resultado.indicativo_numero }
          : null
      );
      setEstadoFinal(resultado.estado);
      setItems(
        resultado.items.map((item) => ({
          ...item,
          valor: '',
          nota: item.nota ?? '',
          descripcionOriginal: item.descripcion,
          cantidadEntregadaOriginal: item.cantidad_entregada,
        }))
      );
      setEvidenciaActual(null);
      setFirmaUrlConsultada(resultado.firma_url ?? null);
      // Precarga el valor real del flag FAIA (viene de select e.* en el
      // backend) -- nunca asumir false, se pisaria un FAIA ya marcado.
      setEsFaia(resultado.es_faia);
      // Misma logica: precarga la nota general real, nunca asumir vacio.
      setNotaGeneral(resultado.nota_general ?? '');
      setNotaGeneralOriginal(resultado.nota_general ?? '');
      setMensaje('');
      navigation.navigate('Confirmando');
    } catch (err: any) {
      // No es un resultado terminal -- se queda en esta pantalla para
      // reintentar (codigo mal tipeado, documento que todavia no se
      // registro, etc.).
      setMensaje(mensajeError(err, 'entrega'));
    } finally {
      setCargando(false);
    }
  };

  const puedeBuscar = !!indicativoBusqueda.trim() && !!tipoBusqueda.trim() && !cargando;

  // Sin borde inferior: la barra de tabs ya suma ese inset (si no, queda
  // doble con los 3 botones de Android).
  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <EvitarTeclado>
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <HeaderEntrega />

          {/* Titulo compacto de la pantalla. Solo informativo, no toca estado. */}
          <View style={estilosBuscar.titulo}>
            <Ionicons name="receipt-outline" size={20} color={ACENTO} />
            <Text style={estilosBuscar.tituloTexto}>{esRemision ? 'Consultar remisión' : 'Consultar factura'}</Text>
          </View>

          <SelectorTipoNumero
            tipo={tipoBusqueda}
            setTipo={setTipoBusqueda}
            tipoCustom={tipoBusquedaCustom}
            setTipoCustom={setTipoBusquedaCustom}
            numero={indicativoBusqueda}
            setNumero={setIndicativoBusqueda}
            tipos={tiposVisibles}
            permitirOtro={false}
          />

          {cargando ? (
            <View style={[styles.tarjeta, styles.estadoBox]}>
              <ActivityIndicator color={ACENTO} />
              <Text style={styles.mensajeSubiendo}>{mensaje || 'Buscando...'}</Text>
            </View>
          ) : mensaje ? (
            <View style={estilosBuscar.errorBox}>
              <Ionicons name="alert-circle-outline" size={18} color="#f87171" />
              <Text style={[styles.textoErrorInline, { flex: 1 }]}>{mensaje}</Text>
            </View>
          ) : null}

          <View style={estilosBuscar.accionesFila}>
            <Pressable
              disabled={!puedeBuscar}
              accessibilityRole="button"
              accessibilityLabel="Buscar"
              style={({ pressed }) => [
                styles.boton,
                styles.botonPrimario,
                estilosBuscar.botonPrincipal,
                !puedeBuscar && styles.botonDeshabilitado,
                pressed && puedeBuscar && styles.botonPresionado,
              ]}
              onPress={() => buscarFactura()}
            >
              <ContenidoBoton color={TEXTO_SOBRE_ACENTO} icono="search-outline" texto={cargando ? 'Buscando...' : 'Buscar'} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Volver"
              style={({ pressed }) => [styles.boton, estilosBuscar.botonVolver, pressed && styles.botonPresionado]}
              onPress={reiniciar}
            >
              <Ionicons name="chevron-back-outline" size={22} color={NEUTRAL_400} />
            </Pressable>
          </View>

        </ScrollView>
      </EvitarTeclado>
    </SafeAreaView>
  );
}

const estilosBuscar = StyleSheet.create({
  titulo: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  tituloTexto: { color: TEXTO_PRIMARIO, fontSize: 18, fontFamily: 'SpaceGrotesk_700Bold' },
  accionesFila: { flexDirection: 'row', gap: 10, alignItems: 'stretch' },
  botonPrincipal: { flex: 1, paddingVertical: 14, minHeight: 48 },
  botonVolver: { width: 52, minHeight: 48, justifyContent: 'center', paddingVertical: 0 },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(248,113,113,0.35)',
    backgroundColor: 'rgba(248,113,113,0.08)',
  },
});
