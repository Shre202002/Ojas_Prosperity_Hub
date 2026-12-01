'use client';

// The host rejects request bodies over about 4.5 MB (it answers with the plain text "Request Entity Too Large", not JSON).
// Photos from a phone camera are often 3-8 MB each, so images are shrunk in the browser before they are uploaded.
export const MAX_TOTAL_UPLOAD_BYTES = 4 * 1024 * 1024;

/** Resizes a photo to at most `maxSide` pixels and re-encodes it as JPEG. PDFs, GIFs and anything that fails are returned unchanged. */
export async function shrinkImage(file: File, maxSide = 1600, quality = 0.8): Promise<File> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') return file;
  try {
    const bitmap = await createImageBitmap(file); // honours the photo's EXIF rotation
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (!blob || blob.size >= file.size) return file;
    return new File([blob], `${file.name.replace(/\.[^.]+$/, '') || 'photo'}.jpg`, { type: 'image/jpeg' });
  } catch { return file; }
}

export const tooLargeMessage = 'Your files are too large to upload together. Use smaller photos or PDFs (under 4 MB in total).';

/** Reads a JSON API response; a non-JSON reply (e.g. the host's 413 page) becomes a readable error instead of "Unexpected token". */
export async function readJson(response: Response): Promise<any> {
  const text = await response.text();
  try { return JSON.parse(text); }
  catch {
    if (response.status === 413 || /request entity too large/i.test(text)) throw new Error(tooLargeMessage);
    throw new Error(response.ok ? 'The server sent an unexpected reply. Please try again.' : `The server could not process the request (error ${response.status}). Please try again.`);
  }
}

export const totalBytes = (files: (File | null | undefined)[]) => files.reduce((sum, f) => sum + (f?.size || 0), 0);
