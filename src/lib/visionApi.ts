import { getMobileBridge } from '../mobile/mobileTypes';

export type VisionMode =
  | 'object'
  | 'scene'
  | 'text'
  | 'translate'
  | 'count'
  | 'qa'
  | 'navigation'
  | 'shopping';

export interface VisionDetectedItem {
  label: string;
  detail: string;
  category?: string;
  box?: [number, number, number, number];
}

export interface VisionAnalysisResult {
  summary: string;
  answer: string;
  extractedText?: string;
  detectedItems: VisionDetectedItem[];
  rawText?: string;
}

export function parseVisionModelPayload(rawText: string): VisionAnalysisResult {
  const trimmed = (rawText || '').trim();
  const stripped = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    const json = JSON.parse(stripped) as Partial<VisionAnalysisResult>;
    const items = Array.isArray(json.detectedItems)
      ? json.detectedItems
          .filter((item): item is VisionDetectedItem => Boolean(item && typeof item.label === 'string'))
          .slice(0, 8)
          .map((item) => ({
            label: item.label.trim(),
            detail: typeof item.detail === 'string' ? item.detail.trim() : '',
            category: typeof item.category === 'string' ? item.category.trim() : undefined,
            box:
              Array.isArray(item.box) &&
              item.box.length === 4 &&
              item.box.every((n) => typeof n === 'number' && Number.isFinite(n))
                ? ([
                    Math.max(0, Math.min(1000, item.box[0])),
                    Math.max(0, Math.min(1000, item.box[1])),
                    Math.max(0, Math.min(1000, item.box[2])),
                    Math.max(0, Math.min(1000, item.box[3])),
                  ] as [number, number, number, number])
                : undefined,
          }))
      : [];

    const summary = typeof json.summary === 'string' && json.summary.trim() ? json.summary.trim() : 'Vision analysis ready.';
    const answer = typeof json.answer === 'string' && json.answer.trim() ? json.answer.trim() : summary;
    const extractedText = typeof json.extractedText === 'string' ? json.extractedText.trim() : undefined;

    return {
      summary,
      answer,
      extractedText,
      detectedItems: items,
      rawText: trimmed,
    };
  } catch {
    return {
      summary: trimmed.split('\n')[0]?.slice(0, 140) || 'Scene analyzed.',
      answer: trimmed || 'Unable to parse vision response.',
      detectedItems: [],
      rawText: trimmed,
    };
  }
}

export function buildVisionPromptForMode(mode: VisionMode, question?: string): string {
  const customQ = (question || '').trim();
  const modeDirective: Record<VisionMode, string> = {
    object: 'Identify the main visible objects with concise details and approximate 0-1000 normalized bounding boxes [ymin, xmin, ymax, xmax].',
    scene: 'Analyze the scene, surroundings, environment type, lighting, and what actions or help apply here.',
    text: 'Read and transcribe all clearly visible text (OCR) in extractedText and summarize its meaning.',
    translate: 'Detect visible foreign text, transcribe it in extractedText, and translate it clearly into natural English / user language.',
    count: 'Count every visible instance of key items accurately and give approximate count or size notes.',
    qa: 'Answer the user question directly based only on what is clearly visible in the image.',
    navigation: 'Identify landmarks, signs, direction cues, or location clues visible in the camera view.',
    shopping: 'Identify visible products, brand/type cues, condition, and practical details cleanly.',
  };

  return [
    `Mode: ${mode.toUpperCase()} — ${modeDirective[mode]}`,
    customQ ? `User Question: ${customQ}` : 'Provide a crisp, helpful visual breakdown.',
    'Respond ONLY as valid JSON matching:',
    '{"summary":"1-2 sentence overview","answer":"Direct concise answer or bullet-ready explanation","extractedText":"Visible text if any else empty string","detectedItems":[{"label":"Object name","detail":"Concise condition/count/location","category":"object|text|environment|tech|plant|person","box":[ymin,xmin,ymax,xmax]}]}',
  ].join('\n');
}

export async function analyzeCameraFrame(params: {
  imageBase64: string;
  mimeType?: string;
  mode: VisionMode;
  question?: string;
}): Promise<VisionAnalysisResult> {
  const mimeType = params.mimeType || 'image/jpeg';
  const bridge = getMobileBridge();

  if (bridge?.analyzeVisionImage) {
    const id = `vis-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const payload = JSON.stringify({
      imageBase64: params.imageBase64,
      mimeType,
      mode: params.mode,
      question: params.question || '',
      prompt: buildVisionPromptForMode(params.mode, params.question),
    });

    const rawResult = await new Promise<string>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        window.removeEventListener('myraa:vision-event', listener as EventListener);
        reject(new Error('Vision analysis timed out. Please try again.'));
      }, 30000);

      const listener = (ev: CustomEvent<{ type: string; id: string; ok?: boolean; text?: string; message?: string }>) => {
        const detail = ev.detail;
        if (!detail || detail.id !== id) return;
        window.clearTimeout(timer);
        window.removeEventListener('myraa:vision-event', listener as EventListener);
        if (detail.ok && detail.text) {
          resolve(detail.text);
        } else {
          reject(new Error(detail.message || 'Vision analysis failed.'));
        }
      };

      window.addEventListener('myraa:vision-event', listener as EventListener);
      bridge.analyzeVisionImage!(id, payload);
    });

    return parseVisionModelPayload(rawResult);
  }

  const res = await fetch('/api/vision/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      imageBase64: params.imageBase64,
      mimeType,
      mode: params.mode,
      question: params.question || '',
    }),
  });

  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(typeof body?.error === 'string' ? body.error : `Vision request failed (${res.status})`);
  }
  if (body?.analysis) {
    return body.analysis as VisionAnalysisResult;
  }
  return parseVisionModelPayload(String(body?.rawText || ''));
}
