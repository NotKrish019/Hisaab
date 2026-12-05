/**
 * In-page camera for scanning bills.
 *
 * Why not <input capture>? That hands off to the phone's Camera app, and on
 * phones with little RAM Android kills Chrome in the background meanwhile:
 * the photo is lost and Chrome shows "Unable to complete previous operation
 * due to low memory". Filming inside the page keeps Chrome in the foreground.
 */

export const inPageCameraSupported = () =>
  typeof navigator !== 'undefined' &&
  typeof window !== 'undefined' &&
  window.isSecureContext &&
  typeof navigator.mediaDevices?.getUserMedia === 'function';

/**
 * Starts the back camera in the given <video>. Resolves to { takePicture() → Blob, stop() }.
 */
export async function startCamera(video) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } },
  });
  video.srcObject = stream;
  video.setAttribute('playsinline', '');
  video.muted = true;
  await video.play();
  const [track] = stream.getVideoTracks();

  const stop = () => {
    for (const each of stream.getTracks()) each.stop();
    video.srcObject = null;
  };

  /** A full-resolution still where the phone supports it (sharper small print), else the video frame. */
  const takePicture = async () => {
    if (typeof globalThis.ImageCapture === 'function' && track) {
      try {
        return await new globalThis.ImageCapture(track).takePhoto();
      } catch {
        /* some phones refuse stills from a live stream: use the frame below */
      }
    }
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!width || !height) throw new Error('The camera is not ready yet. Please try again.');
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    canvas.getContext('2d').drawImage(video, 0, 0, width, height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.95));
    if (!blob) throw new Error('Could not take the photo. Please try again.');
    return blob;
  };

  return { takePicture, stop };
}

/** A short, plain message for a camera that would not start. */
export function cameraErrorMessage(error) {
  if (error?.name === 'NotAllowedError') return 'Camera permission was refused. Allow the camera for this site, or choose a photo from the gallery.';
  if (error?.name === 'NotFoundError' || error?.name === 'OverconstrainedError') return 'No camera was found. Choose a photo from the gallery instead.';
  if (error?.name === 'NotReadableError') return 'The camera is busy in another app. Close it and try again.';
  return 'The camera could not start. Choose a photo from the gallery instead.';
}
