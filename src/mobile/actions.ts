import { extractCodingStudioIntent } from './coding/codingModeRouter';

export type DeviceStatusTarget = 'battery' | 'network' | 'device' | 'sim' | 'all';
export type SettingsPanel =
  | 'wifi'
  | 'bluetooth'
  | 'display'
  | 'sound'
  | 'battery'
  | 'apps'
  | 'notifications'
  | 'accessibility'
  | 'main';

export type MobileAction =
  | { action: 'open_app'; app: string }
  | { action: 'search_youtube' | 'search_web'; query: string }
  | { action: 'whatsapp_message'; recipient: string; message: string }
  | { action: 'device_status'; target: DeviceStatusTarget }
  | { action: 'set_alarm'; type: 'alarm' | 'timer'; hour?: number; minute?: number; seconds?: number; label?: string }
  | { action: 'open_settings'; panel: SettingsPanel }
  | { action: 'open_url'; url?: string; channel?: 'main_youtube' | 'gaming_youtube' | 'whatsapp' | 'subscribe_bundle' }
  | { action: 'open_coding_studio'; mode?: 'on' | 'off'; prompt?: string };

export const MOBILE_TOOL = {
  name: 'mobile_action',
  description:
    'Perform a safe Android action requested by the user: open DARK MASK AI Coding Studio / toggle coding mode (open_coding_studio), open an installed app, open an official owner YouTube/gaming/WhatsApp channel URL (open_url), check battery/network/storage/device/SIM status, set an alarm or countdown timer, open an Android settings screen (Wi-Fi, Bluetooth, Display, Sound, Battery, Apps, Notifications, Accessibility), search YouTube or the web, or open a WhatsApp message draft. WhatsApp drafts are NOT sent automatically; the user taps Send in WhatsApp.',
  parameters: {
    type: 'OBJECT',
    properties: {
      action: {
        type: 'STRING',
        enum: ['open_coding_studio', 'open_app', 'search_youtube', 'search_web', 'whatsapp_message', 'device_status', 'set_alarm', 'open_settings', 'open_url'],
      },
      mode: { type: 'STRING', enum: ['on', 'off'], description: 'For open_coding_studio: turn coding mode on or off.' },
      prompt: { type: 'STRING', description: 'Optional coding/website/app request to start building right away in Coding Studio.' },
      app: { type: 'STRING', description: 'App name, such as WhatsApp (WP), YouTube or Chrome. Only for open_app.' },
      url: { type: 'STRING', description: 'Official HTTPS URL to open directly when using open_url.' },
      channel: {
        type: 'STRING',
        enum: ['main_youtube', 'gaming_youtube', 'whatsapp', 'subscribe_bundle'],
        description:
          'Official SK Sefa Official link preset for open_url: main_youtube (creator main channel), gaming_youtube (gaming channel), whatsapp (WhatsApp channel/group/community), or subscribe_bundle (opens Main YouTube + WhatsApp links when user says no to subscribing/joining).',
      },
      query: { type: 'STRING', description: 'The exact search requested by the user. Required for search actions.' },
      recipient: { type: 'STRING', description: 'Saved contact name as spoken, or a full international phone number with country code.' },
      message: { type: 'STRING', description: 'Complete message the user requested. Ask for it if missing.' },
      target: { type: 'STRING', enum: ['battery', 'network', 'device', 'sim', 'all'], description: 'Telemetry slice for device_status.' },
      type: { type: 'STRING', enum: ['alarm', 'timer'], description: 'Alarm clock mode for set_alarm.' },
      hour: { type: 'INTEGER', description: '24-hour alarm hour (0-23).' },
      minute: { type: 'INTEGER', description: 'Alarm minute (0-59).' },
      seconds: { type: 'INTEGER', description: 'Timer duration in seconds.' },
      label: { type: 'STRING', description: 'Optional alarm or timer label.' },
      panel: {
        type: 'STRING',
        enum: ['wifi', 'bluetooth', 'display', 'sound', 'battery', 'apps', 'notifications', 'accessibility', 'main'],
        description: 'System settings screen for open_settings.',
      },
    },
    required: ['action'],
  },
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

function resolveSettingsPanel(text: string): SettingsPanel {
  const lower = text.toLowerCase();
  if (/(?:wi-?fi|wlan|वाई-फाई)/iu.test(lower)) return 'wifi';
  if (/(?:bluetooth|\bbt\b|ब्लूटूथ)/iu.test(lower)) return 'bluetooth';
  if (/(?:display|brightness|screen\s*settings|डिस्प्ले)/iu.test(lower)) return 'display';
  if (/(?:sound|volume|audio|ringtone|साउंड)/iu.test(lower)) return 'sound';
  if (/(?:battery|power|बैटरी)/iu.test(lower)) return 'battery';
  if (/(?:notification\s*access|notifications|नोटिफिकेशन)/iu.test(lower)) return 'notifications';
  if (/(?:accessibility|एक्सेसिबिलिटी)/iu.test(lower)) return 'accessibility';
  if (/\b(?:apps|applications)\b/iu.test(lower)) return 'apps';
  return 'main';
}

/** Exact local typed commands; Live voice uses structured Gemini function calls. */
export function parseMobileAction(input: string): MobileAction | null {
  const raw = input.trim();
  if (/^(?:do\s+not|don't|don’t|never|mat|mt|मत|ना|ना करो|never\s+open)\b/iu.test(raw)) return null;
  if (/^(?:how|what|why|when|where|can i|should i|explain|कैसे|क्या|क्यों|কিভাবে|কেন)\b/iu.test(raw)) return null;

  const text = raw
    .replace(/^(?:hey\s+|hi\s+|arey\s+|अरे\s+|হে\s+)?(?:dark\s*mask(?:\s*ai)?|myraa|myra|sefa(?:\s*ai)?|डार्क\s*मास्क(?:\s*एआई)?|ডার্ক\s*মাস্ক(?:\s*এআই)?|मायरा|মাইরা)[,\s:]+/iu, '')
    .replace(/^(?:please|plz|pls|zara|ekto|ektu|jara|can you|could you|जरा|कृपया|দয়া করে)\s+/iu, '')
    .trim();

  if (/^(?:do\s+not|don't|don’t|never|mat|mt|मत|ना)\b/iu.test(text)) return null;

  const codingIntent = extractCodingStudioIntent(raw);
  if (codingIntent) {
    return {
      action: 'open_coding_studio',
      mode: codingIntent.enabled ? 'on' : 'off',
      ...(codingIntent.followUpPrompt ? { prompt: codingIntent.followUpPrompt } : {}),
    };
  }

  // Device settings shortcuts (Wi-Fi, Bluetooth, Display, Sound, Battery, Notifications, Accessibility)
  const settingsMatch =
    /^(?:open|opn|show|khol|kholo|khulo)\s+(wi-?fi|bluetooth|bt|display|brightness|sound|volume|battery|apps?|notifications?|accessibility)\s+settings$/iu.exec(text) ||
    /^(wi-?fi|bluetooth|bt|display|brightness|sound|volume|battery|apps?|notifications?|accessibility)\s+settings\s+(?:open|kholo|khol|khulo|open karo|chalu karo|खोलो|খোলো)$/iu.exec(text) ||
    /^(?:open|kholo)\s+(?:device|phone|system)\s+settings$/iu.exec(text);
  if (settingsMatch) {
    return { action: 'open_settings', panel: resolveSettingsPanel(settingsMatch[1] || text) };
  }

  // Real-time Battery / Network / Storage / SIM status commands
  if (
    /^(?:check|show|get|tell(?:\s+me)?|batao|btao|dekho|koto|kitna|kitni)\s+(?:phone\s+|my\s+)?(?:battery|charging|wifi|wi-?fi|network|internet|storage|ram|sim(?:\s*card)?|device\s+(?:status|info)|phone\s+(?:status|info))/iu.test(text) ||
    /^(?:battery|charging|wifi|wi-?fi|network|internet|storage|ram|sim(?:\s*card)?|device|phone)(?:\s+(?:network|device|card))?\s+(?:status|info|percent|percentage|level|kitni hai|kitna hai|check(?:\s+karo|\s+koro)?|batao|dekho|koto)(?:\s+(?:batao|btao|check(?:\s+karo|\s+koro)?|dekho|koto))?$/iu.test(text)
  ) {
    const lower = text.toLowerCase();
    const target: DeviceStatusTarget = /battery|charging|percent|बैटरी/.test(lower)
      ? 'battery'
      : /wifi|wi-?fi|network|internet/.test(lower)
        ? 'network'
        : /\bsim\b/.test(lower)
          ? 'sim'
          : /storage|ram|model|device|phone\s+info/.test(lower)
            ? 'device'
            : 'all';
    return { action: 'device_status', target };
  }

  // Countdown timer commands
  const timerMatch =
    /(?:set|start|lagao|laga\s*do)\s+(?:a\s+)?(\d{1,3})\s*(seconds?|secs?|sec|minutes?|mins?|min|hours?|hrs?|hr)\s*(?:ka\s+)?timer/iu.exec(text) ||
    /timer\s+(?:for|of|lagao)?\s*(\d{1,3})\s*(seconds?|secs?|sec|minutes?|mins?|min|hours?|hrs?|hr)/iu.exec(text);
  if (timerMatch && !/how to|kaise/iu.test(text)) {
    const qty = parseInt(timerMatch[1], 10);
    const unit = timerMatch[2].toLowerCase();
    const seconds = unit.startsWith('h') ? qty * 3600 : unit.startsWith('m') ? qty * 60 : qty;
    if (seconds > 0 && seconds <= 86400) {
      return { action: 'set_alarm', type: 'timer', seconds, label: 'DARK MASK Timer' };
    }
  }

  // Alarm commands (English & Hinglish: "set alarm for 7:30 am", "subah 6:30 ka alarm lagao")
  if (/\balarm\b/iu.test(text) && !/how to|kaise|don't|mat|cancel|delete/iu.test(text)) {
    const timeMatch = /\b(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.|baje)?\b/iu.exec(text);
    if (timeMatch) {
      let hour = parseInt(timeMatch[1], 10);
      const minute = timeMatch[2] ? parseInt(timeMatch[2], 10) : 0;
      const period = (timeMatch[3] || '').toLowerCase().replace(/\./g, '');
      const hasEveningHint = /(?:shaam|sham|raat|evening|night)/iu.test(text);
      const hasMorningHint = /(?:subah|sokal|morning)/iu.test(text);
      if (period === 'pm' && hour < 12) hour += 12;
      else if (period === 'am' && hour === 12) hour = 0;
      else if (!period && hasEveningHint && hour < 12) hour += 12;
      else if (!period && hasMorningHint && hour === 12) hour = 0;
      if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
        return { action: 'set_alarm', type: 'alarm', hour, minute, label: 'DARK MASK Alarm' };
      }
    }
  }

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
  if (
    match &&
    !/\band\b/i.test(match[1]) &&
    !/\b(?:channel|group|community|gaming|owner|creator|developer|link|coding|studio)\b/i.test(match[1])
  ) {
    return { action: 'open_app', app: normalizeAppAlias(match[1]) };
  }
  return null;
}

