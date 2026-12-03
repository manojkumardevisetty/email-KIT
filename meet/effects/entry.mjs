// Exposes background effects to the Meet page (which loads livekit-client as the UMD global LivekitClient).
import { BackgroundProcessor, supportsBackgroundProcessors, supportsModernBackgroundProcessors } from '@livekit/track-processors';

window.GHEffects = {
  supported: () => { try { return supportsModernBackgroundProcessors() || supportsBackgroundProcessors(); } catch { return false; } },
  // all files are served by Meet itself: no third-party downloads during a call
  // iPhone/iPad (Safari and in-app web views): WebKit's WebGL path for MediaPipe often yields no frames, so use the CPU there
  create: (opts) => BackgroundProcessor({ ...opts, ...(/iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent) && /AppleWebKit/.test(navigator.userAgent) && !/Chrome|CriOS|Android/.test(navigator.userAgent) ? { segmenterOptions: { delegate: 'CPU' } } : {}), assetPaths: { tasksVisionFileSet: '/vendor/mediapipe', modelAssetPath: '/vendor/selfie_segmenter.tflite' } }, 'gh-background'),
};
