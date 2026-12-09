// Exposes background effects to the Meet page (which loads livekit-client as the UMD global LivekitClient).
import { BackgroundProcessor, supportsBackgroundProcessors, supportsModernBackgroundProcessors } from '@livekit/track-processors';

window.GHEffects = {
  supported: () => { try { return supportsModernBackgroundProcessors() || supportsBackgroundProcessors(); } catch { return false; } },
  // all files are served by Meet itself: no third-party downloads during a call
  // iPhone/iPad (Safari and in-app web views): WebKit's WebGL path for MediaPipe often yields no frames, so use the CPU there
  // maskBlending 'alpha': soft, per-pixel person edges (hair, shoulders, moving hands) instead of a hard cut-out
  create: (opts) => BackgroundProcessor({ maskBlending: 'alpha', ...opts, ...(/iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent) && /AppleWebKit/.test(navigator.userAgent) && !/Chrome|CriOS|Android/.test(navigator.userAgent) ? { segmenterOptions: { delegate: 'CPU' } } : {}), assetPaths: { tasksVisionFileSet: '/vendor/mediapipe', modelAssetPath: '/vendor/selfie_segmenter.tflite' } }, 'gh-background'),
};

// fetch the effect files in the background so the first blur starts at once (they stay in the browser cache)
window.GHEffects.warm = () => {
  if (window.GHEffects._warm) return; window.GHEffects._warm = true;
  const files = ['/vendor/selfie_segmenter.tflite', '/vendor/mediapipe/vision_wasm_internal.wasm', '/vendor/mediapipe/vision_wasm_internal.js'];
  for (const f of files) fetch(f, { cache: 'force-cache' }).catch(() => {});
};
