export type CameraFacingMode = 'environment' | 'user';
export type CameraCaptureMode = 'photo' | 'video';

export function buildCameraConstraints(
  facingMode: CameraFacingMode,
  relaxed = false,
  mode: CameraCaptureMode = 'video',
): MediaTrackConstraints {
  if (relaxed) {
    return { facingMode: { ideal: facingMode } };
  }
  // Mobile sensors are natively landscape and rotated by the OS. Avoid strict
  // portrait width/height or aspectRatio constraints that trigger OverconstrainedError
  // on older iOS Safari and Android devices; use `ideal` so the browser negotiates
  // the highest native resolution supported by the camera sensor.
  if (mode === 'photo') {
    return {
      facingMode: { ideal: facingMode },
      width: { ideal: 4096 },
      height: { ideal: 2160 },
    };
  }
  return {
    facingMode: { ideal: facingMode },
    width: { ideal: 1920 },
    height: { ideal: 1080 },
  };
}

export async function applyContinuousFocus(video: HTMLVideoElement | null | undefined) {
  const stream = video?.srcObject as MediaStream | null | undefined;
  const track = stream?.getVideoTracks()?.[0];
  if (!track || typeof track.getCapabilities !== 'function' || typeof track.applyConstraints !== 'function') {
    return;
  }
  try {
    const capabilities = track.getCapabilities() as MediaTrackCapabilities & { focusMode?: string[] };
    if (Array.isArray(capabilities.focusMode) && capabilities.focusMode.includes('continuous')) {
      await track.applyConstraints({
        advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet],
      });
    }
  } catch {
    // Ignore devices that reject advanced focus constraints
  }
}

export function supportsCameraTorch(video: HTMLVideoElement | null | undefined): boolean {
  const stream = video?.srcObject as MediaStream | null | undefined;
  const track = stream?.getVideoTracks()?.[0];
  if (!track || typeof track.getCapabilities !== 'function') return false;
  try {
    const capabilities = track.getCapabilities() as MediaTrackCapabilities & { torch?: boolean };
    return Boolean(capabilities.torch);
  } catch {
    return false;
  }
}

export async function setCameraTorch(
  video: HTMLVideoElement | null | undefined,
  enabled: boolean,
): Promise<boolean> {
  const stream = video?.srcObject as MediaStream | null | undefined;
  const track = stream?.getVideoTracks()?.[0];
  if (!track || typeof track.applyConstraints !== 'function') return false;
  try {
    await track.applyConstraints({
      advanced: [{ torch: enabled } as MediaTrackConstraintSet],
    });
    return true;
  } catch {
    return false;
  }
}

export function triggerHaptic(durationMs = 15) {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(durationMs);
    }
  } catch {
    // Ignore unsupported devices
  }
}

/**
 * Fast client-side brightness & sharpness check on a downsampled frame (<15ms).
 * Returns a gentle advisory hint if the image looks very dim or blurry; never hard-blocks.
 */
export function analyzePhotoQuality(previewUrl: string): Promise<string | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const sampleW = 200;
        const sampleH = Math.max(120, Math.round((img.naturalHeight / Math.max(1, img.naturalWidth)) * sampleW));
        const canvas = document.createElement('canvas');
        canvas.width = sampleW;
        canvas.height = sampleH;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, sampleW, sampleH);
        const { data } = ctx.getImageData(0, 0, sampleW, sampleH);

        // Analyze center 60% crop (where the flyer card sits inside the frame)
        const x0 = Math.floor(sampleW * 0.2);
        const x1 = Math.ceil(sampleW * 0.8);
        const y0 = Math.floor(sampleH * 0.25);
        const y1 = Math.ceil(sampleH * 0.75);

        const gray = new Float32Array(sampleW * sampleH);
        let lumaSum = 0;
        let lumaCount = 0;
        for (let y = 0; y < sampleH; y += 1) {
          for (let x = 0; x < sampleW; x += 1) {
            const idx = (y * sampleW + x) * 4;
            const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
            gray[y * sampleW + x] = lum;
            if (x >= x0 && x < x1 && y >= y0 && y < y1) {
              lumaSum += lum;
              lumaCount += 1;
            }
          }
        }

        const avgLuma = lumaSum / Math.max(1, lumaCount);
        if (avgLuma < 42) {
          resolve('Lighting looks dim — move to a brighter spot or retake.');
          return;
        }
        if (avgLuma > 240) {
          resolve('Strong glare detected — tilt slightly to avoid reflections.');
          return;
        }

        // Laplacian variance for focus/blur estimation on center region
        let lapSum = 0;
        let lapSqSum = 0;
        let lapCount = 0;
        for (let y = Math.max(1, y0); y < Math.min(sampleH - 1, y1); y += 1) {
          for (let x = Math.max(1, x0); x < Math.min(sampleW - 1, x1); x += 1) {
            const c = y * sampleW + x;
            const lap =
              -4 * gray[c] +
              gray[c - 1] +
              gray[c + 1] +
              gray[c - sampleW] +
              gray[c + sampleW];
            lapSum += lap;
            lapSqSum += lap * lap;
            lapCount += 1;
          }
        }
        const mean = lapSum / Math.max(1, lapCount);
        const variance = lapSqSum / Math.max(1, lapCount) - mean * mean;
        if (variance < 32) {
          resolve('Photo looks slightly blurry — hold steady and tap Retake for a sharper shot.');
          return;
        }

        resolve(null);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = previewUrl;
  });
}

export function stopVideoElementStream(video: HTMLVideoElement | null | undefined) {
  const stream = video?.srcObject as MediaStream | null | undefined;
  if (!stream) return;
  for (const track of stream.getTracks()) {
    try {
      track.stop();
    } catch {
      // Ignore already-stopped tracks
    }
  }
  if (video) {
    video.srcObject = null;
  }
}

export function isCameraEnvironmentSupported(): { ok: true } | { ok: false; reason: string } {
  if (typeof window === 'undefined') {
    return { ok: false, reason: 'Camera is unavailable in this environment.' };
  }
  if (!window.isSecureContext) {
    return {
      ok: false,
      reason: 'Camera access requires a secure HTTPS connection (or localhost). Open this page over HTTPS on your phone.',
    };
  }
  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
    return {
      ok: false,
      reason: 'This browser does not support live camera access. Please open this link in Safari (iOS) or Chrome (Android).',
    };
  }
  return { ok: true };
}

export function getCameraErrorMessage(error: unknown): string {
  const name =
    typeof error === 'object' && error !== null && 'name' in error
      ? String((error as { name: unknown }).name)
      : '';

  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Camera permission was denied. Allow camera access in your browser settings and try again.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No camera was found on this device.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Your camera is currently busy in another app or tab. Close other camera apps and try again.';
  }
  if (name === 'OverconstrainedError' || name === 'ConstraintNotSatisfiedError') {
    return 'Could not start the selected camera mode. Try flipping the camera or reloading the page.';
  }
  return 'Camera access is unavailable. Please allow camera access in Safari/Chrome and try again.';
}

/**
 * Picks a MediaRecorder MIME type compatible across iOS Safari (14.5+) and Android Chrome.
 * Returns `undefined` when the browser should pick its own native default codec.
 */
export function pickSupportedRecorderMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return undefined;
  }

  const candidates = [
    // iOS Safari (14.5–18+) strongly prefers H.264 MP4
    'video/mp4;codecs=avc1.42E01E',
    'video/mp4;codecs=h264',
    'video/mp4',
    // Android Chrome / Firefox / Edge
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];

  return candidates.find((candidate) => {
    try {
      return MediaRecorder.isTypeSupported(candidate);
    } catch {
      return false;
    }
  });
}

export function normalizeVideoMetadata(rawMimeType: string | undefined): {
  mimeType: string;
  extension: 'mp4' | 'webm';
} {
  const lower = (rawMimeType || '').toLowerCase();
  if (lower.includes('webm')) {
    return { mimeType: 'video/webm', extension: 'webm' };
  }
  return { mimeType: 'video/mp4', extension: 'mp4' };
}

interface ImageCaptureLike {
  takePhoto(photoSettings?: { imageWidth?: number; imageHeight?: number }): Promise<Blob>;
  getPhotoCapabilities?: () => Promise<{
    imageWidth?: { max?: number };
    imageHeight?: { max?: number };
  }>;
}

type ImageCaptureConstructor = new (track: MediaStreamTrack) => ImageCaptureLike;

export async function captureHighQualityPhoto(
  video: HTMLVideoElement | null | undefined,
  filename: string,
): Promise<{ file: File; previewUrl: string } | null> {
  if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
    return null;
  }

  // 1. Prefer the hardware still-photo pipeline (ImageCapture.takePhoto) when
  // supported (Android Chrome / Chromium) for true full-sensor resolution + HDR.
  const stream = video.srcObject as MediaStream | null | undefined;
  const track = stream?.getVideoTracks()?.[0];
  const ImageCaptureCtor = (window as unknown as { ImageCapture?: ImageCaptureConstructor }).ImageCapture;

  if (track && track.readyState === 'live' && typeof ImageCaptureCtor === 'function') {
    try {
      const imageCapture = new ImageCaptureCtor(track);
      let settings: { imageWidth?: number; imageHeight?: number } | undefined;
      if (typeof imageCapture.getPhotoCapabilities === 'function') {
        try {
          const caps = await imageCapture.getPhotoCapabilities();
          if (caps.imageWidth?.max && caps.imageHeight?.max) {
            settings = {
              imageWidth: caps.imageWidth.max,
              imageHeight: caps.imageHeight.max,
            };
          }
        } catch {
          // Fall back to default takePhoto settings
        }
      }
      const photoBlob = await imageCapture.takePhoto(settings);
      if (photoBlob && photoBlob.size > 0) {
        const mime = photoBlob.type || 'image/jpeg';
        const file = new File([photoBlob], filename, { type: mime });
        const previewUrl = await blobToDataUrl(photoBlob);
        return { file, previewUrl };
      }
    } catch {
      // Fall back cleanly to full-resolution video frame capture (e.g. iOS Safari)
    }
  }

  // 2. Full native sensor resolution canvas capture (no downscaling to 720p).
  const width = video.videoWidth;
  const height = video.videoHeight;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(video, 0, 0, width, height);

  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob((result) => resolve(result), 'image/jpeg', 0.96);
  });

  if (blob && blob.size > 0) {
    const file = new File([blob], filename, { type: 'image/jpeg' });
    const previewUrl = await blobToDataUrl(blob);
    return { file, previewUrl };
  }

  const fallbackDataUrl = canvas.toDataURL('image/jpeg', 0.96);
  return {
    file: dataUrlToFile(fallbackDataUrl, filename),
    previewUrl: fallbackDataUrl,
  };
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read captured photo.'));
      }
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read captured photo.'));
    reader.readAsDataURL(blob);
  });
}

export function dataUrlToFile(dataUrl: string, filename: string): File {
  const [header, base64] = dataUrl.split(',');
  const mimeMatch = header.match(/data:([^;]+);/);
  const mimeType = mimeMatch?.[1] || 'image/jpeg';
  const binary = window.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new File([bytes], filename, { type: mimeType });
}
