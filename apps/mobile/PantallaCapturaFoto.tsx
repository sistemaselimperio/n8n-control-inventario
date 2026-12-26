// Paso 1: tomar/elegir la foto de la guia y mandarla al backend para que la
// IA identifique el documento. Primera pantalla de la sesion logueada --
// punto de entrada tanto para un documento nuevo como para re-escanear uno
// existente.
import { useState } from 'react';
import { ActivityIndicator, Alert, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { LinearGradient } from 'expo-linear-gradient';
// manipulateAsync es la API "legacy" de este paquete (SDK 57 la reemplazo por
// una API contextual/orientada a objetos, ver ImageManipulator.manipulate) --
// se usa igual aca por ser mas simple para un solo rotate() puntual, sin
// necesidad de mantener un contexto de manipulacion vivo.
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';

import { procesarEntrega, subirEvidencia } from './api';
import {
  esErrorFacturacionPendiente,
  esErrorFacturaNoSincronizada,
  esErrorFotoRequerida,
  esErrorDespachoEnRemisiones,
  esErrorRemisionEnDespachos,
  esErrorRolNoAutorizado,
  MENSAJE_DESPACHO_EN_REMISIONES,
  MENSAJE_FACTURACION_PENDIENTE,
  MENSAJE_REMISION_EN_DESPACHOS,
  mensajeError,
} from './errorMessages';
import { comprimirParaEnvio, formatearIdentificador, useEntrega } from './EntregaContext';
import {
  ACENTO,
  FUENTE_BODY,
  FUENTE_BODY_SEMI,
  FUENTE_DISPLAY,
  NEUTRAL_400,
  NEUTRAL_500,
  NEUTRAL_700,
  NEUTRAL_800,
  styles,
  TEXTO_PRIMARIO,
  TEXTO_SOBRE_ACENTO,
} from './tema';
import type { DespachosStackParamList } from './Navegacion';
import { DEGRADADO_ACENTO } from './vidrio';

type Props = NativeStackScreenProps<DespachosStackParamList, 'Captura'>;

// Recuadro de foto reutilizado por la evidencia y la foto de traslado.
// Sin foto: todo el recuadro es el boton para abrir la camara, con consejos
// adentro. Con foto: los controles (rotar, ampliar, repetir) van encima de la
// imagen como botones redondos, y mientras se procesa el aviso aparece sobre
// la misma foto -- asi la accion principal de la pantalla queda sola abajo.
function VistaFoto({
  uri,
  deshabilitado,
  procesando,
  mensajeProcesando,
  onTomar,
  onRotar,
  onAmpliar,
  vacioTitulo,
  vacioIcono,
  consejos,
}: {
  uri: string | null;
  deshabilitado: boolean;
  procesando: boolean;
  mensajeProcesando: string;
  onTomar: () => void;
  onRotar: () => void;
  onAmpliar: () => void;
  vacioTitulo: string;
  vacioIcono: keyof typeof Ionicons.glyphMap;
  consejos?: { icono: keyof typeof Ionicons.glyphMap; texto: string }[];
}) {
  if (!uri) {
    return (
      <Pressable
        onPress={onTomar}
        disabled={deshabilitado}
        accessibilityRole="button"
        accessibilityLabel={vacioTitulo}
        style={({ pressed }) => [estilosFoto.vacio, pressed && estilosFoto.vacioPresionado]}
      >
        {/* Esquinas de visor: marcan donde va el documento (quietas). */}
        <View style={[estilosFoto.esquina, estilosFoto.esquinaSupIzq]} />
        <View style={[estilosFoto.esquina, estilosFoto.esquinaSupDer]} />
        <View style={[estilosFoto.esquina, estilosFoto.esquinaInfIzq]} />
        <View style={[estilosFoto.esquina, estilosFoto.esquinaInfDer]} />
        <View style={estilosFoto.circuloCamara}>
          <Ionicons name={vacioIcono} size={34} color={TEXTO_SOBRE_ACENTO} />
        </View>
        <Text style={estilosFoto.vacioTitulo}>{vacioTitulo}</Text>
        {consejos ? (
          <View style={estilosFoto.consejos}>
            {consejos.map((c) => (
              <View key={c.texto} style={estilosFoto.consejo}>
                <Ionicons name={c.icono} size={16} color={ACENTO} />
                <Text style={estilosFoto.consejoTexto}>{c.texto}</Text>
              </View>
            ))}
          </View>
        ) : null}
      </Pressable>
    );
  }

  return (
    <View>
      <Pressable onPress={onAmpliar} disabled={procesando}>
        <Image source={{ uri }} style={styles.preview} resizeMode="cover" />
      </Pressable>

      {!procesando ? (
        <View style={estilosFoto.insigniaLista} pointerEvents="none">
          <Ionicons name="checkmark-circle" size={15} color="#34d399" />
          <Text style={estilosFoto.insigniaListaTexto}>Foto lista</Text>
        </View>
      ) : null}
      {procesando ? (
        <View style={estilosFoto.velo}>
          <ActivityIndicator color={TEXTO_PRIMARIO} size="large" />
          <Text style={estilosFoto.veloTexto}>{mensajeProcesando}</Text>
        </View>
      ) : (
        <View style={estilosFoto.controles}>
          <BotonSobreFoto icono="reload-outline" etiqueta="Rotar" onPress={onRotar} deshabilitado={deshabilitado} />
          <BotonSobreFoto icono="expand-outline" etiqueta="Ampliar" onPress={onAmpliar} deshabilitado={deshabilitado} />
          <BotonSobreFoto icono="camera-reverse-outline" etiqueta="Repetir" onPress={onTomar} deshabilitado={deshabilitado} />
        </View>
      )}
    </View>
  );
}

function BotonSobreFoto({
  icono,
  etiqueta,
  onPress,
  deshabilitado,
}: {
  icono: keyof typeof Ionicons.glyphMap;
  etiqueta: string;
  onPress: () => void;
  deshabilitado: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={deshabilitado}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={etiqueta}
      style={({ pressed }) => [estilosFoto.botonSobreFoto, pressed && { opacity: 0.7 }]}
    >
      <Ionicons name={icono} size={20} color={TEXTO_PRIMARIO} />
      <Text style={estilosFoto.botonSobreFotoTexto}>{etiqueta}</Text>
    </Pressable>
  );
}

const consejosFoto = (esRemision: boolean): { icono: keyof typeof Ionicons.glyphMap; texto: string }[] => [
  { icono: 'sunny-outline', texto: 'Buena luz, sin sombras' },
  { icono: 'scan-outline', texto: 'Documento completo' },
  { icono: 'eye-outline', texto: esRemision ? 'Número de remisión legible' : 'Número de factura legible' },
];

export default function PantallaCapturaFoto({ navigation }: Props) {
  const {
    flujo,
    empleado,
    sede,
    cargando,
    setCargando,
    documentoIdentificado,
    setDocumentoIdentificado,
    setEntregaId,
    setSituacion,
    setEstadoFinal,
    setItems,
    evidenciaActual,
    setEvidenciaActual,
    setFotoAmpliada,
    setEsFaia,
    setNotaGeneral,
    setFirmaUrlConsultada,
    setNotaGeneralOriginal,
    setNecesitaTrasladoConfirmar,
  } = useEntrega();
  const esRemision = flujo === 'remision';
  // La sede de trabajo ya se eligio en el login -- puede no ser la sede del
  // perfil del empleado (ej. cubriendo turno en otra).
  const sedeSeleccionada = sede;

  const [foto, setFoto] = useState<string | null>(null);
  // Solo se llena cuando procesarEntrega devolvio situacion
  // 'necesita_traslado' -- el tipo leido (ej. FEI) pertenece a otra sede
  // distinta de sedeSeleccionada. fotoTraslado es la foto que el bodeguero
  // adjunta para poder seguir igual (ver enviar()).
  // rechazado: true cuando YA se habia adjuntado una foto de traslado y el
  // backend igual devolvio necesita_traslado -- significa que el concepto de
  // esa foto no menciona el numero de esta factura (ver
  // _concepto_referencia_factura en el backend), no que falte adjuntar una.
  const [necesitaTraslado, setNecesitaTraslado] = useState<{
    tipo: string;
    indicativo_numero: string;
    rechazado: boolean;
    // Lectura original de la factura (items + confianza), guardada para
    // reenviarla como _conocido(s) en el reintento -- asi el backend no
    // vuelve a leerla con IA (ver enviar()).
    items: { descripcion: string; cantidad: number }[];
    confianza: Record<string, number>;
  } | null>(null);
  const [fotoTraslado, setFotoTraslado] = useState<string | null>(null);
  const [mensaje, setMensaje] = useState('');
  const usarResultado = async (resultado: ImagePicker.ImagePickerResult) => {
    if (!resultado.canceled && resultado.assets[0]) {
      setFoto(await comprimirParaEnvio(resultado.assets[0].uri));
      // Foto nueva -- si venia de un intento anterior con necesita_traslado,
      // ese aviso ya no aplica (es de OTRO documento).
      setNecesitaTraslado(null);
      setFotoTraslado(null);
      setDocumentoIdentificado(null);
      setMensaje('');
    }
  };

  const tomarFoto = async () => {
    const permiso = await ImagePicker.requestCameraPermissionsAsync();
    if (!permiso.granted) {
      Alert.alert('Permiso requerido', 'Se necesita acceso a la cámara para capturar la guía.');
      return;
    }

    const resultado = await ImagePicker.launchCameraAsync({
      quality: 1,
      allowsEditing: false,
      exif: false,
    });

    await usarResultado(resultado);
  };

  const elegirDeGaleria = async () => {
    const permiso = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permiso.granted) {
      Alert.alert('Permiso requerido', 'Se necesita acceso a las fotos para elegir la guía.');
      return;
    }

    const resultado = await ImagePicker.launchImageLibraryAsync({
      quality: 1,
      allowsEditing: false,
      exif: false,
    });

    await usarResultado(resultado);
  };

  // Rota la foto ya tomada 90° en el momento -- cubre el caso de una guia
  // fotografiada de costado o al reves, sin tener que volver a la camara
  // (ver tambien el refuerzo de orientacion en el prompt de extraccion,
  // vision.py, defensa en profundidad). Genera un archivo nuevo, no pisa el
  // original.
  const rotarFoto = async () => {
    if (!foto) return;
    // WEBP, no JPEG -- foto ya viene en WebP de comprimirParaEnvio, si esto
    // devolviera JPEG se perderia esa optimizacion apenas alguien rota.
    const resultado = await manipulateAsync(foto, [{ rotate: 90 }], {
      compress: 0.9,
      format: SaveFormat.WEBP,
    });
    setFoto(resultado.uri);
  };

  // Espejo de tomarFoto/elegirDeGaleria, pero para la foto de traslado --
  // solo aparecen cuando necesitaTraslado esta seteado (ver enviar()).
  const usarResultadoTraslado = async (resultado: ImagePicker.ImagePickerResult) => {
    if (!resultado.canceled && resultado.assets[0]) {
      setFotoTraslado(await comprimirParaEnvio(resultado.assets[0].uri));
    }
  };

  const tomarFotoTraslado = async () => {
    const permiso = await ImagePicker.requestCameraPermissionsAsync();
    if (!permiso.granted) {
      Alert.alert('Permiso requerido', 'Se necesita acceso a la cámara para capturar el traslado.');
      return;
    }
    const resultado = await ImagePicker.launchCameraAsync({ quality: 1, allowsEditing: false, exif: false });
    await usarResultadoTraslado(resultado);
  };

  const elegirTrasladoDeGaleria = async () => {
    const permiso = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permiso.granted) {
      Alert.alert('Permiso requerido', 'Se necesita acceso a las fotos para elegir el traslado.');
      return;
    }
    const resultado = await ImagePicker.launchImageLibraryAsync({ quality: 1, allowsEditing: false, exif: false });
    await usarResultadoTraslado(resultado);
  };

  // Mismo tratamiento que rotarFoto, para la foto de traslado.
  const rotarFotoTraslado = async () => {
    if (!fotoTraslado) return;
    const resultado = await manipulateAsync(fotoTraslado, [{ rotate: 90 }], {
      compress: 0.9,
      format: SaveFormat.WEBP,
    });
    setFotoTraslado(resultado.uri);
  };

  // Paso 1: sube la foto y le pide al backend que identifique el documento.
  // Si ya se adjunto una foto de traslado (necesitaTraslado de un intento
  // anterior), se sube y se reenvia junto con la evidencia -- pero la
  // factura NO se vuelve a leer con IA: se reenvian tipo/indicativo_numero/
  // items/confianza ya leidos la primera vez (ver payload mas abajo), asi el
  // backend confia en esa lectura en vez de arriesgarse a que la IA lea algo
  // distinto en el reintento (no es determinista).
  const enviar = async () => {
    if (!foto || !sedeSeleccionada || !empleado) return;
    setCargando(true);
    setMensaje('Subiendo evidencia...');

    try {
      const { url, hash } = await subirEvidencia(foto);
      setEvidenciaActual({ url, hash });

      let trasladoUrl: string | undefined;
      if (fotoTraslado) {
        setMensaje('Subiendo traslado...');
        const subida = await subirEvidencia(fotoTraslado);
        trasladoUrl = subida.url;
      }

      setMensaje('Extrayendo datos con IA...');

      const resultado = await procesarEntrega({
        evidencia_url: url,
        hash_evidencia: hash,
        sede_origen_id: sedeSeleccionada.id,
        operador_id: empleado.id,
        capturado_at: new Date().toISOString(),
        traslado_url: trasladoUrl,
        flujo,
        // Reintento sobre la misma foto (necesitaTraslado ya seteado de un
        // intento anterior): se reenvia la lectura original en vez de dejar
        // que el backend vuelva a leer la factura con IA.
        ...(necesitaTraslado
          ? {
              tipo_conocido: necesitaTraslado.tipo,
              indicativo_numero_conocido: necesitaTraslado.indicativo_numero,
              items_conocidos: necesitaTraslado.items,
              confianza_conocida: necesitaTraslado.confianza,
            }
          : {}),
      });

      if (resultado.situacion === 'necesita_traslado') {
        const yaHabiaTraslado = !!trasladoUrl;
        setNecesitaTraslado({
          tipo: resultado.tipo,
          indicativo_numero: resultado.indicativo_numero,
          rechazado: yaHabiaTraslado,
          // El backend devuelve la misma lectura que recibio (propia o
          // _conocida) -- se vuelve a guardar aca para que un segundo
          // rechazo del traslado siga reenviando la lectura original, nunca
          // una nueva de la IA.
          items: resultado.items.map((i) => ({ descripcion: i.descripcion, cantidad: i.cantidad_entregada })),
          confianza: resultado.confianza,
        });
        if (yaHabiaTraslado) {
          // La foto que se mando no correspondia a esta factura -- se
          // limpia para obligar a elegir una nueva, no reintentar la misma.
          setFotoTraslado(null);
        }
        setMensaje('');
        return;
      }

      setNecesitaTraslado(null);
      setFotoTraslado(null);

      setEntregaId(resultado.id);
      setSituacion(resultado.situacion);
      // Aviso temprano de traslado PARA CONFIRMAR (necesitaTrasladoConfirmar
      // en EntregaContext) -- no confundir con el estado local
      // necesitaTraslado de esta misma pantalla, que es el de CREAR (otro
      // mecanismo, otra forma). Solo llega en true al re-escanear un
      // documento pendiente que le pertenece a otra sede (situacion
      // 'actualizable'); en 'nueva' el documento se acaba de crear con esta
      // misma sede, nunca hace falta.
      setNecesitaTrasladoConfirmar(
        resultado.requiere_traslado
          ? { tipo: resultado.tipo, indicativo_numero: resultado.indicativo_numero }
          : null
      );
      setEstadoFinal(resultado.estado);
      setDocumentoIdentificado({ tipo: resultado.tipo, indicativo_numero: resultado.indicativo_numero });
      // Precarga el switch FAIA con el valor real del documento (false en uno
      // recien creado, o el que ya tenia si es una re-confirmacion) -- nunca
      // asumir false a mano, se pisaria un FAIA ya marcado en otra visita.
      setEsFaia(resultado.es_faia);
      // Misma logica que esFaia: precarga la nota general real, nunca
      // asumir vacio a mano (se perderia una ya escrita en otra visita).
      // notaGeneralOriginal queda fija en este valor -- Confirmando la usa
      // para saber si el bodeguero de verdad cambio la nota.
      setNotaGeneral(resultado.nota_general ?? '');
      setNotaGeneralOriginal(resultado.nota_general ?? '');
      // Antes solo llegaba via buscarEntrega -- ahora procesarEntrega
      // tambien la trae (ver procesar_extraccion), asi "Ver Datos de
      // Entrega" puede mostrar la ultima firma aunque se haya llegado
      // re-fotografiando en vez de consultando la factura.
      setFirmaUrlConsultada(resultado.firma_url ?? null);
      setItems(
        resultado.items.map((item) => {
          // En 'nueva' el backend inserta cantidad_entregada = 0 y guarda lo
          // leido por la IA en cantidad_pendiente (ver procesar_extraccion).
          // Localmente cantidad_entregada representa la "Cantidad leida" del
          // documento (ver ItemFormulario en EntregaContext), asi que se
          // precarga desde cantidad_pendiente.
          const cantidadLeida = resultado.situacion === 'nueva' ? item.cantidad_pendiente : item.cantidad_entregada;
          return {
            ...item,
            cantidad_entregada: cantidadLeida,
            valor: '',
            nota: item.nota ?? '',
            descripcionOriginal: item.descripcion,
            cantidadEntregadaOriginal: cantidadLeida,
          };
        })
      );
      setMensaje('');
      navigation.navigate('Confirmando');
    } catch (err: any) {
      // Foto ilegible: el backend no llego a crear nada (ver ExtraccionIlegible
      // en el backend) -- se queda en esta pantalla para repetir la foto ahi
      // mismo, a diferencia de cualquier otro error (que sigue a Resultado).
      if (err?.status === 422 && typeof err?.detail === 'string' && err.detail.startsWith('No se pudo leer el documento')) {
        setCargando(false);
        Alert.alert(
          'Foto no procesable',
          'No se pudo leer el documento. Toma otra foto con mejor luz y encuadre.',
          [{ text: 'Entendido' }]
        );
        return; // se queda en Captura, foto sigue puesta, listo para repetir
      }

      // Documento de la otra tab (RM2/RM3/RSF en Despachos, o cualquier otro tipo
      // en Remisiones): el backend no creo nada -- se queda en Captura y se
      // le dice a que tab ir.
      if (esErrorRemisionEnDespachos(err) || esErrorDespachoEnRemisiones(err)) {
        setCargando(false);
        Alert.alert(
          esErrorRemisionEnDespachos(err) ? 'Es una remisión' : 'No es una remisión',
          esErrorRemisionEnDespachos(err) ? MENSAJE_REMISION_EN_DESPACHOS : MENSAJE_DESPACHO_EN_REMISIONES,
          [{ text: 'Entendido' }]
        );
        return; // se queda en Captura, foto sigue puesta
      }

      // RolNoAutorizado (403): el rol de este usuario no puede procesar aca.
      if (esErrorRolNoAutorizado(err)) {
        setCargando(false);
        Alert.alert('Sin permiso', err.detail, [{ text: 'Entendido' }]);
        return;
      }

      // Factura de un tipo que SysCafe pre-crea y todavia no llego: no se
      // creo nada (ver FacturaAunNoSincronizada) -- se ofrece esperar o
      // buscarla por numero.
      if (esErrorFacturaNoSincronizada(err)) {
        setCargando(false);
        Alert.alert('Factura aún no llega', err.detail, [
          { text: 'Entendido' },
          { text: 'Buscar por número', onPress: () => navigation.navigate('Buscar') },
        ]);
        return;
      }

      // Entrega de SysCafe sin foto de la guia (ver FotoRequerida).
      if (esErrorFotoRequerida(err)) {
        setCargando(false);
        Alert.alert('Falta la foto', err.detail, [{ text: 'Entendido' }]);
        return;
      }

      // Pedido todavia no facturado por punto de venta: tampoco se creo nada
      // (ver entregas.py) -- misma logica que la foto ilegible, se queda aca
      // para reintentar mas tarde en vez de navegar a Resultado.
      if (esErrorFacturacionPendiente(err)) {
        setCargando(false);
        Alert.alert('Pedido no facturado', MENSAJE_FACTURACION_PENDIENTE, [{ text: 'Entendido' }]);
        return; // se queda en Captura, foto sigue puesta, listo para repetir
      }

      setEstadoFinal('error');
      const textoError: string =
        err?.status === 409
          ? (err?.detail ?? 'Este documento ya fue entregado por completo — acción bloqueada.')
          : mensajeError(err, 'entrega');

      if (err?.status === 409) {
        // Ya no queda nada pendiente: es la alerta mas importante del flujo
        // (evita doble despacho entre sedes) — un popup nativo no se puede
        // pasar por alto como el texto en pantalla.
        Alert.alert('Nada pendiente', textoError, [{ text: 'Entendido' }]);
      }
      navigation.navigate('Resultado', { mensaje: textoError });
    } finally {
      setCargando(false);
    }
  };

  // Si necesitaTraslado esta activo (el tipo leido pertenece a otra sede),
  // hace falta tambien la foto del traslado para poder reenviar.
  const puedeEnviar = !!foto && !!sedeSeleccionada && !cargando && (!necesitaTraslado || !!fotoTraslado);

  // Sin borde inferior: la barra de tabs ya suma ese inset (si no, queda
  // doble con los 3 botones de Android).
  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* Encabezado propio de Captura: titulo de la tarea, quien y donde
            (Salir vive en Inicio), y los pasos del registro. */}
        <View style={estilosFoto.encabezado}>
          <Text style={estilosFoto.titulo} accessibilityRole="header">
            {esRemision ? 'Registrar remisión' : 'Registrar despacho'}
          </Text>
          {empleado && sede ? (
            <View style={estilosFoto.identidad}>
              <Ionicons name="location" size={14} color={ACENTO} />
              <Text style={estilosFoto.identidadTexto} numberOfLines={1}>
                {empleado.nombre} · {sede.nombre}
              </Text>
            </View>
          ) : null}
        </View>

        <View style={estilosFoto.pasos} accessibilityLabel={`Paso 1 de 3: foto${foto ? ' lista' : ''}. Luego cantidades y listo.`}>
          {[
            { n: 1, texto: 'Foto' },
            { n: 2, texto: 'Cantidades' },
            { n: 3, texto: 'Listo' },
          ].map((paso, i) => {
            const actual = paso.n === 1;
            const hecho = paso.n === 1 && !!foto;
            return (
              <View key={paso.n} style={[estilosFoto.paso, i > 0 && estilosFoto.pasoConLinea]}>
                {i > 0 ? <View style={estilosFoto.pasoLinea} /> : null}
                <View style={[estilosFoto.pasoNumero, actual && estilosFoto.pasoNumeroActual, hecho && estilosFoto.pasoNumeroHecho]}>
                  {hecho ? (
                    <Ionicons name="checkmark" size={14} color="#fff" />
                  ) : (
                    <Text style={[estilosFoto.pasoNumeroTexto, actual && estilosFoto.pasoNumeroTextoActual]}>{paso.n}</Text>
                  )}
                </View>
                <Text style={[estilosFoto.pasoTexto, actual && estilosFoto.pasoTextoActual]}>{paso.texto}</Text>
              </View>
            );
          })}
        </View>

        <View style={estilosFoto.marcoFoto}>
          {documentoIdentificado ? (
            <View style={styles.filaConIcono}>
              <Text style={styles.badgeIdentificador}>
                {formatearIdentificador(documentoIdentificado.tipo, documentoIdentificado.indicativo_numero)}
              </Text>
            </View>
          ) : null}
          <VistaFoto
            uri={foto}
            deshabilitado={cargando}
            procesando={cargando && !necesitaTraslado}
            mensajeProcesando={mensaje}
            onTomar={tomarFoto}
            onRotar={rotarFoto}
            onAmpliar={() => foto && setFotoAmpliada(foto)}
            vacioTitulo={esRemision ? 'Toca para fotografiar la remisión' : 'Toca para fotografiar la factura'}
            vacioIcono="camera"
            consejos={consejosFoto(esRemision)}
          />
        </View>

        {necesitaTraslado ? (
          <View style={[styles.tarjeta, estilosFoto.tarjetaTraslado]}>
            <View style={styles.filaConIcono}>
              <Ionicons name="swap-horizontal" size={18} color="#fbbf24" />
              <Text style={[styles.etiquetaSeccion, { color: '#fbbf24' }]}>Traslado requerido</Text>
            </View>
            <Text style={styles.previewSubtexto}>
              {necesitaTraslado.rechazado
                ? 'La foto del traslado no menciona el número de esta factura -- prueba con la correcta.'
                : `El documento "${
                    formatearIdentificador(necesitaTraslado.tipo, necesitaTraslado.indicativo_numero) ??
                    necesitaTraslado.tipo
                  }" pertenece a otra sede -- para procesarlo desde acá, adjunta una foto del traslado.`}
            </Text>
            <VistaFoto
              uri={fotoTraslado}
              deshabilitado={cargando}
              procesando={cargando}
              mensajeProcesando={mensaje}
              onTomar={tomarFotoTraslado}
              onRotar={rotarFotoTraslado}
              onAmpliar={() => fotoTraslado && setFotoAmpliada(fotoTraslado)}
              vacioTitulo="Toca para tomar la foto del traslado"
              vacioIcono="document-attach"
            />
            <Pressable
              disabled={cargando}
              style={({ pressed }) => [estilosFoto.botonSecundario, pressed && styles.botonPresionado]}
              onPress={elegirTrasladoDeGaleria}
            >
              <Ionicons name="images-outline" size={18} color={NEUTRAL_400} />
              <Text style={estilosFoto.botonSecundarioTexto}>Elegir de galería</Text>
            </Pressable>
          </View>
        ) : null}

        {/* Aviso de procesando fuera de la foto solo si no hay foto donde
            mostrarlo (no deberia pasar, pero que no quede sin feedback). */}
        {cargando && !foto ? (
          <View style={[styles.tarjeta, styles.estadoBox]}>
            <ActivityIndicator color={ACENTO} />
            <Text style={styles.mensajeSubiendo}>{mensaje}</Text>
          </View>
        ) : null}

        <View style={styles.acciones}>
          {/* Una sola accion principal grande: tomar la foto, o enviarla si
              ya esta. El resto queda como botones chicos lado a lado. */}
          {/* Una sola accion principal grande: tomar la foto, o enviarla si
              ya esta. Dorado con degradado, icono en disco oscuro. */}
          <Pressable
            disabled={foto ? !puedeEnviar : cargando}
            accessibilityRole="button"
            accessibilityState={{ disabled: foto ? !puedeEnviar : cargando, busy: cargando }}
            onPress={foto ? enviar : tomarFoto}
            style={({ pressed }) => [
              estilosFoto.botonPrincipal,
              (foto ? !puedeEnviar : cargando) && estilosFoto.botonApagado,
              pressed && estilosFoto.botonPresionado,
            ]}
          >
            <LinearGradient colors={DEGRADADO_ACENTO} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
            <View style={estilosFoto.discoBoton}>
              {cargando ? (
                <ActivityIndicator color={ACENTO} size="small" />
              ) : (
                <Ionicons name={foto ? 'send' : 'camera'} size={20} color={ACENTO} />
              )}
            </View>
            <View style={{ flex: 1 }}>
              <Text style={estilosFoto.botonPrincipalTexto}>
                {foto ? (cargando ? 'Procesando…' : 'Enviar y procesar') : 'Tomar foto'}
              </Text>
              <Text style={estilosFoto.botonPrincipalSub}>
                {foto ? `Se lee la ${esRemision ? 'remisión' : 'factura'} y sigues con cantidades` : 'Abre la cámara del celular'}
              </Text>
            </View>
            {!cargando ? <Ionicons name="arrow-forward" size={22} color={TEXTO_SOBRE_ACENTO} /> : null}
          </Pressable>

          <View style={estilosFoto.filaSecundaria}>
            <Pressable
              disabled={cargando}
              style={({ pressed }) => [estilosFoto.botonSecundario, pressed && styles.botonPresionado]}
              onPress={elegirDeGaleria}
            >
              <View style={estilosFoto.discoSecundario}>
                <Ionicons name="images" size={18} color={ACENTO} />
              </View>
              <Text style={estilosFoto.botonSecundarioTexto}>{foto ? 'Otra de galería' : 'Desde galería'}</Text>
            </Pressable>

            <Pressable
              disabled={cargando}
              style={({ pressed }) => [estilosFoto.botonSecundario, pressed && styles.botonPresionado]}
              onPress={() => {
                setMensaje('');
                navigation.navigate('Buscar');
              }}
            >
              <View style={estilosFoto.discoSecundario}>
                <Ionicons name="search" size={18} color={ACENTO} />
              </View>
              <Text style={estilosFoto.botonSecundarioTexto}>Buscar por número</Text>
            </Pressable>
          </View>
        </View>
      </ScrollView>

    </SafeAreaView>
  );
}

const ESQUINA = 26;

const estilosFoto = StyleSheet.create({
  encabezado: { gap: 6 },
  titulo: { color: TEXTO_PRIMARIO, fontSize: 26, fontFamily: FUENTE_DISPLAY, lineHeight: 31 },
  identidad: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  identidadTexto: { flexShrink: 1, color: 'rgba(245,243,239,0.75)', fontSize: 14, fontFamily: FUENTE_BODY_SEMI },

  // Pasos del registro: 1 Foto, 2 Cantidades, 3 Listo.
  pasos: { flexDirection: 'row', alignItems: 'center' },
  paso: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  // Pasos 2 y 3 crecen: la linea que los une rellena el espacio parejo.
  pasoConLinea: { flex: 1 },
  pasoLinea: { flex: 1, height: 1.5, backgroundColor: NEUTRAL_700, marginHorizontal: 6 },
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
  pasoNumeroHecho: { borderColor: '#3d8e33', backgroundColor: '#3d8e33' },
  pasoNumeroTexto: { color: NEUTRAL_400, fontSize: 12.5, fontFamily: FUENTE_BODY_SEMI },
  pasoNumeroTextoActual: { color: ACENTO },
  pasoTexto: { flexShrink: 1, color: NEUTRAL_400, fontSize: 13.5, fontFamily: FUENTE_BODY_SEMI },
  pasoTextoActual: { color: TEXTO_PRIMARIO },

  marcoFoto: { gap: 10 },
  vacio: {
    height: 340,
    borderRadius: 22,
    backgroundColor: '#0f2350',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 14,
    padding: 24,
  },
  vacioPresionado: { backgroundColor: '#14295c' },
  esquina: { position: 'absolute', width: ESQUINA, height: ESQUINA, borderColor: ACENTO },
  esquinaSupIzq: { top: 18, left: 18, borderTopWidth: 3, borderLeftWidth: 3, borderTopLeftRadius: 8 },
  esquinaSupDer: { top: 18, right: 18, borderTopWidth: 3, borderRightWidth: 3, borderTopRightRadius: 8 },
  esquinaInfIzq: { bottom: 18, left: 18, borderBottomWidth: 3, borderLeftWidth: 3, borderBottomLeftRadius: 8 },
  esquinaInfDer: { bottom: 18, right: 18, borderBottomWidth: 3, borderRightWidth: 3, borderBottomRightRadius: 8 },
  circuloCamara: {
    width: 76,
    height: 76,
    borderRadius: 38,
    backgroundColor: ACENTO,
    alignItems: 'center',
    justifyContent: 'center',
  },
  vacioTitulo: { color: TEXTO_PRIMARIO, fontSize: 17, fontFamily: FUENTE_BODY_SEMI, textAlign: 'center' },
  // Consejos como lista corta y legible, no como chips.
  consejos: { alignSelf: 'stretch', gap: 8, marginTop: 4, paddingHorizontal: 12 },
  consejo: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  consejoTexto: { flex: 1, color: 'rgba(245,243,239,0.78)', fontSize: 14, fontFamily: FUENTE_BODY },
  insigniaLista: {
    position: 'absolute',
    top: 10,
    left: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 14,
    backgroundColor: 'rgba(8,22,51,0.82)',
  },
  insigniaListaTexto: { color: TEXTO_PRIMARIO, fontSize: 13, fontFamily: FUENTE_BODY_SEMI },
  controles: {
    position: 'absolute',
    left: 10,
    right: 10,
    bottom: 10,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 8,
  },
  botonSobreFoto: {
    flex: 1,
    maxWidth: 110,
    minHeight: 56,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    borderRadius: 16,
    backgroundColor: 'rgba(8,22,51,0.85)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.16)',
  },
  botonSobreFotoTexto: { color: TEXTO_PRIMARIO, fontSize: 13, fontFamily: FUENTE_BODY_SEMI },
  velo: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 14,
    backgroundColor: 'rgba(8,22,51,0.72)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    padding: 20,
  },
  veloTexto: { color: TEXTO_PRIMARIO, fontSize: 15, fontFamily: FUENTE_BODY_SEMI, textAlign: 'center' },
  tarjetaTraslado: { borderColor: 'rgba(251,191,36,0.45)' },
  botonPrincipal: {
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
  discoBoton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: TEXTO_SOBRE_ACENTO,
  },
  botonPrincipalTexto: { color: TEXTO_SOBRE_ACENTO, fontSize: 19, fontFamily: FUENTE_DISPLAY, lineHeight: 24 },
  botonPrincipalSub: { color: 'rgba(11,29,69,0.75)', fontSize: 13, fontFamily: FUENTE_BODY_SEMI },
  filaSecundaria: { flexDirection: 'row', gap: 10 },
  botonSecundario: {
    flex: 1,
    minHeight: 60,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.14)',
    backgroundColor: '#0f2350',
  },
  discoSecundario: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(245,197,66,0.14)',
  },
  botonSecundarioTexto: { flexShrink: 1, color: TEXTO_PRIMARIO, fontSize: 14.5, fontFamily: FUENTE_BODY_SEMI },
});
