/**
 * Real-time front-camera face tracking engine.
 * Operates strictly in transient memory (no photo saving, no uploads).
 * Uses Chromium's native FaceDetector when available and falls back to a
 * fast transient 96x72 luminance/chrominance face-region tracker so head tilt,
 * eye gaze, blinking, and mouth movement work everywhere including Android WebView.
 */

export interface FaceTrackingPose {
  detected: boolean;
  /** Left / right head turn normalized in [-1, 1] */
  yaw: number;
  /** Up / down head tilt normalized in [-1, 1] */
  pitch: number;
  /** Head roll normalized in [-0.6, 0.6] */
  roll: number;
  /** Horizontal iris look offset [-1, 1] */
  gazeX: number;
  /** Vertical iris look offset [-1, 1] */
  gazeY: number;
  /** Left / right blink closure [0 = open, 1 = closed] */
  blinkLeft: number;
  blinkRight: number;
  /** Mouth openness [0 = closed, 1 = open] */
  mouthOpen: number;
  /** Subtle smile score [0, 1] */
  smile: number;
  /** Normalized bounding box in source frame [0..1] */
  faceBox: { x: number; y: number; width: number; height: number } | null;
  confidence: number;
  updatedAt: number;
}

export const NEUTRAL_FACE_POSE: FaceTrackingPose = {
  detected: false,
  yaw: 0,
  pitch: 0,
  roll: 0,
  gazeX: 0,
  gazeY: 0,
  blinkLeft: 0,
  blinkRight: 0,
  mouthOpen: 0,
  smile: 0.15,
  faceBox: null,
  confidence: 0,
  updatedAt: 0,
};

interface NativeDetectedFace {
  boundingBox: { x: number; y: number; width: number; height: number };
  landmarks?: Array<{ type: string; locations: Array<{ x: number; y: number }> }>;
}

interface NativeFaceDetector {
  detect(source: HTMLVideoElement): Promise<NativeDetectedFace[]>;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export class FaceTracker {
  private videoEl: HTMLVideoElement | null = null;
  private workCanvas: HTMLCanvasElement;
  private workCtx: CanvasRenderingContext2D | null;
  private detector: NativeFaceDetector | null = null;
  private running = false;
  private rafId = 0;
  private lastSampleAt = 0;
  private baselineEyeLum = 0;
  private baselineMouthDiff = 0;
  private smooth: FaceTrackingPose = { ...NEUTRAL_FACE_POSE };
  private onPose: (pose: FaceTrackingPose) => void;

  constructor(onPose: (pose: FaceTrackingPose) => void) {
    this.onPose = onPose;
    this.workCanvas = document.createElement('canvas');
    this.workCanvas.width = 96;
    this.workCanvas.height = 72;
    this.workCtx = this.workCanvas.getContext('2d', { willReadFrequently: true });

    const w = window as unknown as { FaceDetector?: new (opts?: { fastMode?: boolean; maxDetectedFaces?: number }) => NativeFaceDetector };
    if (typeof w.FaceDetector === 'function') {
      try {
        this.detector = new w.FaceDetector({ fastMode: true, maxDetectedFaces: 1 });
      } catch {
        this.detector = null;
      }
    }
  }

  public start(video: HTMLVideoElement): void {
    this.videoEl = video;
    if (this.running) return;
    this.running = true;
    const loop = (now: number) => {
      if (!this.running) return;
      this.rafId = requestAnimationFrame(loop);
      if (now - this.lastSampleAt < 45) return; // ~22fps light CPU footprint for Android
      this.lastSampleAt = now;
      void this.sampleFrame(now);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  public stop(): void {
    this.running = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    this.videoEl = null;
    this.baselineEyeLum = 0;
    this.baselineMouthDiff = 0;
  }

  private async sampleFrame(now: number): Promise<void> {
    const video = this.videoEl;
    if (!video || !this.running || video.readyState < 2 || !video.videoWidth || !video.videoHeight) {
      return;
    }

    let box: { x: number; y: number; width: number; height: number } | null = null;
    let landmarkYaw = 0;
    let landmarkPitch = 0;
    let landmarkRoll = 0;
    let landmarkMouth = 0;
    let usedNative = false;

    if (this.detector) {
      try {
        const faces = await this.detector.detect(video);
        if (faces && faces.length > 0) {
          const face = faces[0];
          const vw = video.videoWidth;
          const vh = video.videoHeight;
          box = {
            x: clamp(face.boundingBox.x / vw, 0, 1),
            y: clamp(face.boundingBox.y / vh, 0, 1),
            width: clamp(face.boundingBox.width / vw, 0.08, 1),
            height: clamp(face.boundingBox.height / vh, 0.08, 1),
          };
          usedNative = true;

          const eyes = face.landmarks?.filter((l) => l.type === 'eye') ?? [];
          const mouth = face.landmarks?.find((l) => l.type === 'mouth');
          if (eyes.length >= 2 && eyes[0].locations[0] && eyes[1].locations[0]) {
            const left = eyes[0].locations[0];
            const right = eyes[1].locations[0];
            const dy = right.y - left.y;
            const dx = Math.max(1, Math.abs(right.x - left.x));
            landmarkRoll = clamp(Math.atan2(dy, dx), -0.45, 0.45);
          }
          if (mouth?.locations?.[0]) {
            const boxCy = face.boundingBox.y + face.boundingBox.height * 0.72;
            landmarkMouth = clamp((mouth.locations[0].y - boxCy) / Math.max(8, face.boundingBox.height) + 0.15, 0, 0.5);
          }
        }
      } catch {
        this.detector = null;
      }
    }

    // Analyze transient 96x72 downsample for responsive tracking, blink, and mouth aperture
    const w = this.workCanvas.width;
    const h = this.workCanvas.height;
    let fallbackDetected = false;
    let cxNorm = 0.5;
    let cyNorm = 0.45;
    let estBoxW = 0.42;
    let estBoxH = 0.54;
    let eyeContrast = 0;
    let mouthContrast = 0;

    if (this.workCtx) {
      this.workCtx.drawImage(video, 0, 0, w, h);
      const img = this.workCtx.getImageData(0, 0, w, h);
      const data = img.data;

      let sumWeight = 0;
      let sumX = 0;
      let sumY = 0;
      let minX = w;
      let maxX = 0;
      let minY = h;
      let maxY = 0;

      for (let y = 4; y < h - 4; y++) {
        for (let x = 8; x < w - 8; x++) {
          const i = (y * w + x) * 4;
          const r = data[i];
          const g = data[i + 1];
          const b = data[i + 2];
          // Broad skin-tone / illuminated face-region weight works across skin tones & lighting
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          const warm = r >= g * 0.92 && r > b * 0.95 && lum > 42 && lum < 245;
          if (!warm) continue;
          // Center prior keeps foreground face distinct from background walls
          const dx = (x / w - 0.5) * 1.4;
          const dy = (y / h - 0.46) * 1.4;
          const weight = Math.max(0.1, 1.3 - (dx * dx + dy * dy));
          sumWeight += weight;
          sumX += x * weight;
          sumY += y * weight;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }

      if (sumWeight > w * h * 0.05) {
        fallbackDetected = true;
        cxNorm = sumX / sumWeight / w;
        cyNorm = sumY / sumWeight / h;
        estBoxW = clamp((maxX - minX) / w, 0.22, 0.72);
        estBoxH = clamp((maxY - minY) / h, 0.28, 0.85);
      }

      const activeBox = box ?? {
        x: clamp(cxNorm - estBoxW / 2, 0.05, 0.9),
        y: clamp(cyNorm - estBoxH / 2, 0.05, 0.9),
        width: estBoxW,
        height: estBoxH,
      };
      if (!box && fallbackDetected) box = activeBox;

      // Sample eye-band and mouth-band luminance inside activeBox for natural blink & speech reactivity
      const eyeY0 = clamp(Math.round((activeBox.y + activeBox.height * 0.3) * h), 0, h - 1);
      const eyeY1 = clamp(Math.round((activeBox.y + activeBox.height * 0.44) * h), eyeY0 + 1, h);
      const eyeX0 = clamp(Math.round((activeBox.x + activeBox.width * 0.2) * w), 0, w - 1);
      const eyeX1 = clamp(Math.round((activeBox.x + activeBox.width * 0.8) * w), eyeX0 + 1, w);

      let eyeSum = 0;
      let eyeCount = 0;
      for (let y = eyeY0; y < eyeY1; y++) {
        for (let x = eyeX0; x < eyeX1; x++) {
          const i = (y * w + x) * 4;
          eyeSum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
          eyeCount++;
        }
      }
      const eyeLum = eyeCount ? eyeSum / eyeCount : 100;
      if (this.baselineEyeLum === 0) this.baselineEyeLum = eyeLum;
      else this.baselineEyeLum = lerp(this.baselineEyeLum, eyeLum, 0.06);
      eyeContrast = clamp((eyeLum - this.baselineEyeLum) / 14, 0, 1);

      const mY0 = clamp(Math.round((activeBox.y + activeBox.height * 0.66) * h), 0, h - 1);
      const mY1 = clamp(Math.round((activeBox.y + activeBox.height * 0.82) * h), mY0 + 1, h);
      const mX0 = clamp(Math.round((activeBox.x + activeBox.width * 0.32) * w), 0, w - 1);
      const mX1 = clamp(Math.round((activeBox.x + activeBox.width * 0.68) * w), mX0 + 1, w);

      let darkMouth = 0;
      let mouthCount = 0;
      for (let y = mY0; y < mY1; y++) {
        for (let x = mX0; x < mX1; x++) {
          const i = (y * w + x) * 4;
          const l = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
          if (l < 85) darkMouth++;
          mouthCount++;
        }
      }
      const mRatio = mouthCount ? darkMouth / mouthCount : 0;
      if (this.baselineMouthDiff === 0) this.baselineMouthDiff = mRatio;
      else this.baselineMouthDiff = lerp(this.baselineMouthDiff, mRatio, 0.05);
      mouthContrast = clamp((mRatio - this.baselineMouthDiff * 0.8) * 2.8, 0, 1);
    }

    const detected = usedNative || fallbackDetected;
    if (box) {
      const centerX = box.x + box.width * 0.5;
      const centerY = box.y + box.height * 0.48;
      // Front camera is mirrored: turning head left shifts centroid right in raw stream -> negate for natural avatar mirroring
      landmarkYaw = clamp((0.5 - centerX) * 2.3, -1, 1);
      landmarkPitch = clamp((centerY - 0.48) * 2.1, -1, 1);
    }

    const targetYaw = detected ? landmarkYaw : 0;
    const targetPitch = detected ? landmarkPitch : 0;
    const targetRoll = detected ? (landmarkRoll || landmarkYaw * -0.14) : 0;
    const targetGazeX = clamp(targetYaw * 0.85, -1, 1);
    const targetGazeY = clamp(targetPitch * 0.75, -1, 1);
    const targetBlink = detected ? (eyeContrast > 0.42 ? 1 : 0) : 0;
    const targetMouth = detected ? clamp(Math.max(landmarkMouth, mouthContrast), 0, 1) : 0;

    this.smooth = {
      detected,
      yaw: lerp(this.smooth.yaw, targetYaw, 0.28),
      pitch: lerp(this.smooth.pitch, targetPitch, 0.28),
      roll: lerp(this.smooth.roll, targetRoll, 0.22),
      gazeX: lerp(this.smooth.gazeX, targetGazeX, 0.32),
      gazeY: lerp(this.smooth.gazeY, targetGazeY, 0.32),
      blinkLeft: lerp(this.smooth.blinkLeft, targetBlink, 0.45),
      blinkRight: lerp(this.smooth.blinkRight, targetBlink, 0.45),
      mouthOpen: lerp(this.smooth.mouthOpen, targetMouth, 0.35),
      smile: lerp(this.smooth.smile, detected ? 0.28 + Math.max(0, 0.25 - targetMouth * 0.2) : 0.15, 0.12),
      faceBox: box,
      confidence: usedNative ? 0.94 : fallbackDetected ? 0.74 : 0,
      updatedAt: now,
    };

    this.onPose({ ...this.smooth });
  }
}
