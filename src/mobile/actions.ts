export type MobileAction = { action: 'open_app'; app: string } | { action: 'search_youtube' | 'search_web'; query: string } | { action: 'whatsapp_message'; recipient: string; message: string };
export const MOBILE_TOOL = {
  name: 'mobile_action',
  description: 'Perform an Android action requested by the user: open an installed app, search YouTube, search the web in Chrome/browser, or open a WhatsApp message draft for a saved contact or international number. WhatsApp drafts are NOT sent; the user taps Send in WhatsApp. Never invent recipients, numbers or successful actions.',
  parameters: { type: 'OBJECT', properties: {
    action: { type: 'STRING', enum: ['open_app', 'search_youtube', 'search_web', 'whatsapp_message'] },
    app: { type: 'STRING', description: 'App name, such as WhatsApp (WP), YouTube or Chrome. Only for open_app.' },
    query: { type: 'STRING', description: 'The exact search requested by the user. Required for search actions.' },
    recipient: { type: 'STRING', description: 'Saved contact name as spoken, or a full international phone number with country code. Contacts are resolved locally.' },
    message: { type: 'STRING', description: 'Complete message the user requested. Ask for it if missing.' },
  }, required: ['action'] },
};
function normalizeAppAlias(app: string): string {
  const cleaned = app.trim();
  const lower = cleaned.toLowerCase();
  if (/^(?:watsapp|whatsap|whatapp|whtsapp|whatsup)$/.test(lower)) return 'WhatsApp';
  if (/^(?:yt|utube|youtub|ytube)$/.test(lower)) return 'YouTube';
  if (/^(?:chrom|crome)$/.test(lower)) return 'Chrome';
  if (/^(?:gogle|googl)$/.test(lower)) return 'Google';
  return cleaned;
}

/** Exact local typed commands; Live voice uses structured Gemini function calls. */
export function parseMobileAction(input: string): MobileAction | null {
  const raw = input.trim();
  if (/^(?:do\s+not|don't|don’t|never|mat|mt|मत|ना|ना करो|never\s+open)\b/iu.test(raw)) return null;
  if (/^(?:how|what|why|when|where|can i|should i|कैसे|क्या|क्यों|কিভাবে|কেন)\b/iu.test(raw)) return null;

  const text = raw
    .replace(/^(?:hey\s+|hi\s+|arey\s+|अरे\s+|হে\s+)?(?:myraa|myra|sefa|sefa\s*ai|मायरा|মাইরা)[,\s:]+/iu, '')
    .replace(/^(?:please|plz|pls|zara|ekto|ektu|jara|can you|could you|जरा|कृपया|দয়া করে)\s+/iu, '')
    .trim();

  if (/^(?:do\s+not|don't|don’t|never|mat|mt|मत|ना)\b/iu.test(text)) return null;

  let match =
    /^(?:open\s+)?(?:youtube|you tube|yt|utube|youtub|ytube)(?:\s+and)?\s+(?:search|serch|srch)(?:\s+for)?\s+(.+)$/i.exec(text) ||
    /^(?:search|serch|srch)(?:\s+for)?\s+(.+?)\s+(?:on|in)\s+(?:youtube|you tube|yt|utube|youtub|ytube)$/i.exec(text) ||
    /^(?:youtube|you tube|yt|utube|यूट्यूब|ইউটিউব)\s+(?:par|pe|mein|me|te|पर|में)\s+(.+?)\s+(?:search karo|search koro|search|dhundo|khujo|khojo|chala do|chalao|play karo|सर्च करो|चलाओ|খোঁজো|সার্চ করো)$/iu.exec(text);
  if (match) return { action: 'search_youtube', query: match[1].trim() };

  match =
    /^(?:open\s+)?(?:chrome|chrom|crome|google chrome|google|gogle|googl|browser)(?:\s+and)?\s+(?:search|serch|srch)(?:\s+for)?\s+(.+)$/i.exec(text) ||
    /^(?:search|serch|srch)(?:\s+for)?\s+(.+?)\s+(?:on|in)\s+(?:chrome|chrom|crome|google|gogle|browser)$/i.exec(text) ||
    /^(?:chrome|google|browser|क्रोम|गूगल)\s+(?:par|pe|mein|me|te|पर|में)\s+(.+?)\s+(?:search karo|search koro|search|dhundo|khujo|khojo|सर्च करो|ढूंढो|খোঁজো|সার্চ করো)$/iu.exec(text);
  if (match) return { action: 'search_web', query: match[1].trim() };

  match =
    /^(?:message|msg|text|mgs)\s+(.+?)\s+(?:on|in|using)\s+(?:whatsapp|watsapp|whatsap|whatapp|whtsapp|wp|wa)\s*:\s*(.+)$/is.exec(text) ||
    /^(?:whatsapp|watsapp|whatsap|wp|wa)\s+(?:message|msg|mgs)(?:\s+to)?\s+(.+?)\s*:\s*(.+)$/is.exec(text);
  if (match) return { action: 'whatsapp_message', recipient: match[1].trim(), message: match[2].trim() };

  const openText = text.replace(/[.!?।]+$/u, '');
  if (/\b(?:mat|na|nahi|mat kholo|मत|ना)\b/iu.test(openText)) return null;

  match =
    /^(?:open|opn|opne|launch|khol|kholo|khulo)\s+([\p{L}\p{N}][\p{L}\p{N} ._-]{0,79})$/iu.exec(openText) ||
    /^(whatsapp|watsapp|whatsap|whatapp|whtsapp|wp|wa|youtube|utube|youtub|ytube|yt|chrome|chrom|crome|google|gogle|spotify|camera|settings|maps|google maps|calculator|clock|gmail|instagram|telegram)\s+(?:kholo|khol do|khol|khulo|khule dao|open karo|open koro|chalu karo|chalu koro|खोलो|खोल दो|चालू करो|ओपन करो|খোলো|খুলে দাও|চালু করো)$/iu.exec(
      openText,
    );
  if (match && !/\band\b/i.test(match[1])) return { action: 'open_app', app: normalizeAppAlias(match[1]) };
  return null;
}

