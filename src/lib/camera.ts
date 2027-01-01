export type CameraFacingMode = 'environment' | 'user';

export function buildCameraConstraints(
  facingMode: CameraFacingMode,
  relaxed = false,
): MediaTrackConstraints {
  if (relaxed) {
    return { facingMode: { ideal: facingMode } };
  }
  // Mobile sensors are natively landscape and rotated by the OS. Avoid strict
  // portrait width/height or aspectRatio constraints that trigger OverconstrainedError
  // on older iOS Safari and Android devices; crop/frame in CSS and canvas instead.
  return {
    facingMode: { ideal: facingMode },
    width: { ideal: 1280 },
    height: { ideal: 720 },
  };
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

export function capturePortraitFrame(video: HTMLVideoElement | null | undefined): string | null {
  if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
    return null;
  }

  const targetWidth = 720;
  const targetHeight = 1280;
  const targetRatio = targetWidth / targetHeight;
  const sourceWidth = video.videoWidth;
  const sourceHeight = video.videoHeight;
  const sourceRatio = sourceWidth / sourceHeight;

  let sx = 0;
  let sy = 0;
  let sw = sourceWidth;
  let sh = sourceHeight;

  if (sourceRatio > targetRatio) {
    sw = sourceHeight * targetRatio;
    sx = (sourceWidth - sw) / 2;
  } else if (sourceRatio < targetRatio) {
    sh = sourceWidth / targetRatio;
    sy = (sourceHeight - sh) / 2;
  }

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, targetWidth, targetHeight);
  return canvas.toDataURL('image/jpeg', 0.9);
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
