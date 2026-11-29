export const MAX_DIMENSION = 1600;
const JPEG_QUALITY = 0.85;

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(new Error('Could not read the photo.'));
    reader.readAsDataURL(blob);
  });
}

/**
 * Shrinks a phone photo (often 4-12 MB) to a sharp ~300 KB JPEG before upload.
 * Saves the shopkeeper's mobile data and makes scanning faster.
 */
export async function prepareImage(file) {
  if (!file || !file.type.startsWith('image/')) throw new Error('Please choose a photo of the bill.');

  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error('This photo format is not supported. Please use a JPEG or PNG photo.');
  }
  const scale = Math.min(1, MAX_DIMENSION / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvasToImage(canvas);
}

/** A drawn canvas (resized photo or camera frame) → the upload payload. */
export async function canvasToImage(canvas) {
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY));
  if (!blob) throw new Error('Could not process the photo.');
  return { base64: await blobToBase64(blob), mimeType: 'image/jpeg', previewUrl: URL.createObjectURL(blob) };
}
