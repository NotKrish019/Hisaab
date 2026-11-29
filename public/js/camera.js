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
 * Starts the back camera in the given <video>. Resolves to
 * { capture(maxDimension) → canvas, stop() }.
 */
export async function startCamera(video) {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 2560 }, height: { ideal: 1440 } },
  });
  video.srcObject = stream;
  video.setAttribute('playsinline', '');
  video.muted = true;
  await video.play();

  const stop = () => {
    for (const track of stream.getTracks()) track.stop();
    video.srcObject = null;
  };

  const capture = (maxDimension) => {
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!width || !height) throw new Error('The camera is not ready yet. Please try again.');
    const scale = Math.min(1, maxDimension / Math.max(width, height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    return canvas;
  };

  return { capture, stop };
}

/** A short, plain message for a camera that would not start. */
export function cameraErrorMessage(error) {
  if (error?.name === 'NotAllowedError') return 'Camera permission was refused. Allow the camera for this site, or choose a photo from the gallery.';
  if (error?.name === 'NotFoundError' || error?.name === 'OverconstrainedError') return 'No camera was found. Choose a photo from the gallery instead.';
  if (error?.name === 'NotReadableError') return 'The camera is busy in another app. Close it and try again.';
  return 'The camera could not start. Choose a photo from the gallery instead.';
}
