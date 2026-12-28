// Consulta directa por codigo de factura, sin pasar por una foto -- el
// documento ya existe por definicion, asi que reusa la misma pantalla de
// confirmacion de items que el flujo de re-escaneo.
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';

import { buscarEntrega, listarPendientesSyscafe, type PendienteSyscafe } from './api';
import EvitarTeclado from './EvitarTeclado';
import { mensajeError } from './errorMessages';
import { HeaderEntrega, useEntrega } from './EntregaContext';
import SelectorTipoNumero, { tiposPorFlujo } from './SelectorTipoNumero';
import {
  ACENTO,
  ContenidoBoton,
  NEUTRAL_400,
  NEUTRAL_500,
  NEUTRAL_700,
  styles,
  TEXTO_PRIMARIO,
  TEXTO_SOBRE_ACENTO,
} from './tema';
import type { DespachosStackParamList } from './Navegacion';

type Props = NativeStackScreenProps<DespachosStackParamList, 'Buscar'>;

// Remisiones (RM2/RM3/RSF) tienen su propia pestaña: la lista de pendientes
// de SysCafe se separa igual que el resto de la app.
const TIPOS_REMISION = ['RM2', 'RM3', 'RSF'];

function fechaCorta(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('es-CO', { day: '2-digit', month: 'short' });
}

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

  // Facturas pre-creadas por SysCafe con algo pendiente: se cargan al entrar,
  // con pull-to-refresh, y se filtran por el numero que se va escribiendo.
  const [pendientes, setPendientes] = useState<PendienteSyscafe[]>([]);
  const [cargandoLista, setCargandoLista] = useState(false);
  const [refrescando, setRefrescando] = useState(false);
  const [errorLista, setErrorLista] = useState('');

  const cargarPendientes = useCallback(async (q: string) => {
    setCargandoLista(true);
    try {
      setPendientes(await listarPendientesSyscafe(q));
      setErrorLista('');
    } catch (err) {
      setErrorLista(mensajeError(err, 'entrega'));
    } finally {
      setCargandoLista(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      cargarPendientes(indicativoBusqueda);
      // Solo al volver a la pantalla; el filtrado al escribir va aparte.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [cargarPendientes])
  );

  useEffect(() => {
    const temporizador = setTimeout(() => cargarPendientes(indicativoBusqueda), 350);
    return () => clearTimeout(temporizador);
  }, [indicativoBusqueda, cargarPendientes]);

  const refrescar = async () => {
    setRefrescando(true);
    await cargarPendientes(indicativoBusqueda);
    setRefrescando(false);
  };

  const pendientesVisibles = pendientes.filter((p) => TIPOS_REMISION.includes(p.tipo) === esRemision);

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
          refreshControl={
            <RefreshControl refreshing={refrescando} onRefresh={refrescar} tintColor={ACENTO} colors={[ACENTO]} />
          }
        >
          <HeaderEntrega />

          {/* Hero -- explica de entrada que hace esta pantalla, antes de
              mostrar los campos. Puramente informativo, no toca estado. */}
          <View style={[styles.tarjeta, estilosBuscar.hero]}>
            <View style={estilosBuscar.heroIcono}>
              <Ionicons name="receipt-outline" size={28} color={ACENTO} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={estilosBuscar.heroTitulo}>{esRemision ? 'Consultar remisión' : 'Consultar factura'}</Text>
              <Text style={styles.previewSubtexto}>
                Busca un documento ya registrado por tipo y número para cargar o actualizar sus cantidades.
              </Text>
            </View>
          </View>

          <SelectorTipoNumero
            tipo={tipoBusqueda}
            setTipo={setTipoBusqueda}
            tipoCustom={tipoBusquedaCustom}
            setTipoCustom={setTipoBusquedaCustom}
            numero={indicativoBusqueda}
            setNumero={setIndicativoBusqueda}
            tipos={tiposVisibles}
            permitirOtro={!esRemision}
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

          <View style={styles.acciones}>
            <Pressable
              disabled={!puedeBuscar}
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
            <Pressable style={({ pressed }) => [styles.boton, pressed && styles.botonPresionado]} onPress={reiniciar}>
              <ContenidoBoton icono="chevron-back-outline" texto="Volver" color={NEUTRAL_400} />
            </Pressable>
          </View>

          <View style={estilosBuscar.listaEncabezado}>
            <Text style={styles.etiquetaSeccion}>Facturas pendientes de SysCafé</Text>
            {cargandoLista ? <ActivityIndicator size="small" color={ACENTO} /> : null}
          </View>
          {errorLista ? (
            <View style={estilosBuscar.errorBox}>
              <Ionicons name="alert-circle-outline" size={18} color="#f87171" />
              <Text style={[styles.textoErrorInline, { flex: 1 }]}>{errorLista}</Text>
            </View>
          ) : pendientesVisibles.length === 0 && !cargandoLista ? (
            <Text style={styles.previewSubtexto}>No hay facturas pendientes</Text>
          ) : (
            pendientesVisibles.map((p) => (
              <Pressable
                key={p.id}
                disabled={cargando}
                style={({ pressed }) => [styles.tarjeta, estilosBuscar.fila, pressed && styles.botonPresionado]}
                onPress={() => buscarFactura(p.tipo, p.indicativo_numero)}
              >
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={estilosBuscar.filaTitulo}>{`${p.tipo} ${p.indicativo_numero}`}</Text>
                  <Text style={styles.previewSubtexto} numberOfLines={1}>
                    {p.sin_bodega
                      ? 'Sin productos de bodega'
                      : p.n_items > 1
                        ? `${p.n_items} productos`
                        : p.primer_item || '1 producto'}
                  </Text>
                </View>
                <Text style={estilosBuscar.filaFecha}>{fechaCorta(p.capturado_at)}</Text>
                <Ionicons name="chevron-forward" size={18} color={NEUTRAL_500} />
              </Pressable>
            ))
          )}
        </ScrollView>
      </EvitarTeclado>
    </SafeAreaView>
  );
}

const estilosBuscar = StyleSheet.create({
  hero: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  heroIcono: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: 'rgba(245,197,66,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroTitulo: { color: TEXTO_PRIMARIO, fontSize: 17, fontFamily: 'SpaceGrotesk_700Bold' },
  botonPrincipal: { paddingVertical: 18 },
  listaEncabezado: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 },
  fila: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12, borderColor: NEUTRAL_700 },
  filaTitulo: { color: TEXTO_PRIMARIO, fontSize: 16, fontFamily: 'SpaceGrotesk_700Bold' },
  filaFecha: { color: NEUTRAL_500, fontSize: 12 },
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
