// Exposes background effects to the Meet page (which loads livekit-client as the UMD global LivekitClient).
import { BackgroundProcessor, supportsBackgroundProcessors, supportsModernBackgroundProcessors } from '@livekit/track-processors';

window.GHEffects = {
  supported: () => { try { return supportsModernBackgroundProcessors() || supportsBackgroundProcessors(); } catch { return false; } },
  // all files are served by Meet itself: no third-party downloads during a call
  create: (opts) => BackgroundProcessor({ ...opts, assetPaths: { tasksVisionFileSet: '/vendor/mediapipe', modelAssetPath: '/vendor/selfie_segmenter.tflite' } }, 'gh-background'),
};
