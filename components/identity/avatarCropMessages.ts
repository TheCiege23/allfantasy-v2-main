import { defineMessages } from '@/lib/i18n/messages'

export const avatarCropMessages = defineMessages({
  en: {
    title: 'Position your picture',
    description: 'Drag to move, pinch or use the slider to zoom.',
    cancel: 'Cancel',
    save: 'Save picture',
    uploading: 'Uploading…',
    cropArea: 'Profile picture crop area',
    zoom: 'Zoom',
    rotate: 'Rotate',
    rotateLabel: 'Rotate 90 degrees',
    openFailed: 'That image could not be opened. Try a different one.',
    prepareFailed: 'Could not prepare the image on this device.',
    cropFailed: 'Could not save the crop on this device.',
  },
  es: {
    title: 'Ajusta tu foto',
    description: 'Arrastra para mover; pellizca o usa el control para acercar.',
    cancel: 'Cancelar',
    save: 'Guardar foto',
    uploading: 'Subiendo…',
    cropArea: 'Área de recorte de la foto de perfil',
    zoom: 'Zoom',
    rotate: 'Girar',
    rotateLabel: 'Girar 90 grados',
    openFailed: 'No se pudo abrir esa imagen. Prueba con otra.',
    prepareFailed: 'No se pudo preparar la imagen en este dispositivo.',
    cropFailed: 'No se pudo guardar el recorte en este dispositivo.',
  },
})
