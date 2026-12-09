export type AutoReplyLangCode = 'ar' | 'bn_script' | 'hi_script' | 'bn' | 'hi' | 'en';
export type AutoReplyLengthMode = 'short' | 'match' | 'detailed';
export type AutoReplyHumorLevel = 'off' | 'light' | 'fun';

export interface ReplyWordBounds {
  minWords: number;
  maxWords: number;
  maxOutputTokens: number;
  isLongQuery: boolean;
}

const ARABIC_SCRIPT_REGEX = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/;
const BENGALI_SCRIPT_REGEX = /[\u0980-\u09FF]/;
const DEVANAGARI_SCRIPT_REGEX = /[\u0900-\u097F]/;

const BANGLISH_REGEX =
  /\b(kemon|kmn|kmno|kemne|kemni|kemno|korcho|korchho|korchi|korchhi|korbo|krbo|koro|korben|korchis|korbi|korecho|koreche|korechi|korlam|kortsi|kortesi|bhalo|valo|vlo|bhlo|bhalobashi|valobashi|valobasi|achen|acho|accho|achho|aso|achi|achhi|achis|acchi|asi|ami|tumi|tmi|tui|tor|apni|amake|amk|tomake|tmk|apnake|amar|amr|tomar|tmr|apnar|kothay|kothai|kothae|keno|kn|kno|ekhon|ekhn|ajke|aajke|kalke|hoyeche|hoyechhe|hoise|hocche|hoche|hobe|hbe|holo|gelo|hoyni|hoini|jabo|jabe|jabi|asbo|ashbo|aschi|asbi|asho|esho|bolcho|bolchi|blcho|blchi|bolbo|bolecho|bolbi|khabi|thakbi|parbi|bujhli|lagche|lagchhe|chilo|chhilo|ekhane|okhane|sathe|shathe|dao|nao|khub|dhonnobad|nomoshkar|dada|didi|bondhu|bujhte|bujhlam|parchi|parbo|parbona|parina|parben|lagbe|lgbe|chai|chao|kotha|bangla|banglate|banglay|banglish|shono|shuncho|shun|ekta|akta|duita|onek|kichu|kichhu|kisu|beshi|baje|shundor|sundor|likhe|pathao|pathiye|chobi|gaan|sotti|darun|fatafati|khushi|khabar|khobor|khbr|khabo|kheyecho|khaisos|khechis|ghum|ghumabo|ghumache|bari|barite|pagol|kire|ekdom|ektu|hyan|hean|thikache|thikase|byapar|bepar)\b/gi;

const HINGLISH_REGEX =
  /\b(kya|ky|kyaa|kaise|kaese|kayese|kese|kse|kaisa|kaisi|hai|he|hain|hoon|hu|haan|han|hanji|nahi|nhi|nah|naa|ni|mujhe|mujhko|mjhe|mera|meri|mere|tera|teri|tere|tum|tumhe|tumko|aap|aapko|apko|karo|kro|kardo|krdo|karna|krna|karti|karta|theek|thik|thk|bhai|yaar|yar|dost|accha|achha|acha|namaste|shukriya|batao|btao|bata|bta|samjhao|likho|likh|bhej|bhejo|khol|kholo|kyun|kyu|kyn|kab|kahan|kaha|kahaan|kidhar|kidhr|kaun|kitna|kitni|bahut|bohot|bht|abhi|abi|kal|aaj|chahiye|chahie|mat|samajh|bolo|bol|suno|sun|oye|arey|arre|pagal|kuch|kch|chal|bas|sahi|mast|bakwas|chup|kaam|khana|khaana|soja|mein|ghar|parivar|pata|gf|bf|naraj|naraaz|manao|usko|isko|hmm|hm|tu|na)\b/gi;

const ENGLISH_SIGNAL_REGEX =
  /\b(the|what|who|where|when|why|how|please|thanks|thank|hello|hey|good|morning|afternoon|evening|night|sorry|welcome|write|send|email|message|caption|description|reply|draft|about|your|you|can|could|would|should|this|that|with|from|for|help|tell|make|give|explain|today|are|is|am|doing|fine|busy|call|later|link|youtube|channel|are you|joke|sad|upset|feeling|tired|friends)\b/i;

export function extractLastIncomingSegment(text: string): string {
  const clean = String(text || '').trim();
  if (!clean) return '';
  const lines = clean
    .split(/\r?\n+/)
    .map((line) => line.trim())
    .filter(Boolean);
  return lines.length > 0 ? lines[lines.length - 1] : clean;
}

function countMatches(text: string, regex: RegExp): number {
  const clone = new RegExp(regex.source, regex.flags.includes('g') ? regex.flags : `${regex.flags}g`);
  const matches = text.match(clone);
  return matches ? matches.length : 0;
}

function detectLanguageSingle(segment: string, preferredLanguage = 'hi-IN'): AutoReplyLangCode | null {
  const clean = segment.trim();
  if (!clean) return null;
  if (ARABIC_SCRIPT_REGEX.test(clean)) return 'ar';
  if (BENGALI_SCRIPT_REGEX.test(clean)) return 'bn_script';
  if (DEVANAGARI_SCRIPT_REGEX.test(clean)) return 'hi_script';
  const lower = clean.toLowerCase();
  const bnCount = countMatches(lower, BANGLISH_REGEX);
  const hiCount = countMatches(lower, HINGLISH_REGEX);
  if (bnCount > 0 && bnCount >= hiCount) return 'bn';
  if (hiCount > 0 && hiCount > bnCount) return 'hi';
  if (ENGLISH_SIGNAL_REGEX.test(lower)) return 'en';
  if (/^[a-z0-9\s.,!?'"():;/@#+\-]+$/i.test(clean) && !bnCount && !hiCount) {
    if (preferredLanguage === 'bn-IN') return 'bn';
    if (preferredLanguage === 'hi-IN' && clean.split(/\s+/).length <= 2) return null;
    return 'en';
  }
  return null;
}

/**
 * Detect language/script giving strict priority to the sender's last message.
 */
export function detectAutoReplyLanguage(text: string, preferredLanguage = 'hi-IN'): AutoReplyLangCode {
  const lastSegment = extractLastIncomingSegment(text);
  const lastLang = detectLanguageSingle(lastSegment, preferredLanguage);
  if (lastLang) return lastLang;
  const fullLang = detectLanguageSingle(String(text || ''), preferredLanguage);
  if (fullLang) return fullLang;
  if (preferredLanguage === 'bn-IN') return 'bn';
  if (preferredLanguage === 'en-IN' || preferredLanguage === 'en-US' || preferredLanguage === 'auto') return 'en';
  return 'hi';
}

export function getLanguageDisplayLabel(lang: AutoReplyLangCode): string {
  switch (lang) {
    case 'ar':
      return 'Arabic (Arabic script)';
    case 'bn_script':
      return 'Bengali (Bengali script)';
    case 'bn':
      return 'Banglish (Bengali in Latin letters)';
    case 'hi_script':
      return 'Hindi (Devanagari script)';
    case 'hi':
      return 'Hinglish (Hindi in Latin letters)';
    case 'en':
    default:
      return 'English';
  }
}

export function getLanguageBadgeCode(lang: string | undefined): string {
  switch ((lang || '').toLowerCase()) {
    case 'ar':
      return 'AR';
    case 'bn_script':
    case 'bn':
      return 'BN';
    case 'hi_script':
      return 'HI';
    case 'hi':
      return 'HINGLISH';
    case 'en':
      return 'EN';
    default:
      return (lang || 'AUTO').toUpperCase();
  }
}

export function countWords(text: string): number {
  const trimmed = String(text || '').trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export function isSincereAiQuestion(text: string): boolean {
  const last = extractLastIncomingSegment(text).toLowerCase().replace(/[?!.,"']+/g, ' ').replace(/\s+/g, ' ').trim();
  const full = String(text || '').toLowerCase().replace(/[?!.,"']+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!last && !full) return false;
  // Casual banter like "pata ni / ai hai na tu / kuch bata de" asks "kuch bata de" as the final turn, NOT a sincere identity inquiry.
  if (/\b(kuch\s+bata\s+de|bata\s+de|pata\s+ni)\b/.test(last)) {
    return false;
  }
  const check = (s: string) =>
    /^(?:hey|hi|bro|bhai|yaar|oye|suno|tell\s+me|sach\s+bata|sach\s+bol)?\s*(?:are\s+(?:you|u)\s+(?:an?\s+)?(?:ai|bot|robot|artificial\s+intelligence|human\s+or\s+ai)|r\s+u\s+(?:an?\s+)?(?:ai|bot)|is\s+this\s+(?:an?\s+)?(?:ai|bot)|kya\s+(?:tu|tum|aap)\s+(?:ek\s+)?(?:ai|bot|robot)\s+(?:ho|hai|hain)|(?:tu|tum)\s+(?:ai|bot)\s+(?:ho|hai)\s+kya|tumi\s+ki\s+(?:ai|bot)|apni\s+ki\s+(?:ai|bot)|sach\s+mein\s+(?:ai|bot)|real\s+hai\s+ya\s+ai)\s*$/i.test(s)
    || /(?:هل\s+أنت\s+(?:ذكاء\s+اصطناعي|بوت|روبوت)|انت\s+(?:ذكاء\s+اصطناعي|بوت))/.test(text);
  return check(last) || (last.split(/\s+/).length <= 8 && check(full));
}

export function isOtpOrBankMessage(text: string): boolean {
  const raw = String(text || '').trim();
  if (!raw) return false;
  const lower = raw.toLowerCase();
  const hasOtpDigits = /\b\d{4,8}\b/.test(raw);
  const looksOtp =
    hasOtpDigits
    && /\b(otp|one[\s-]?time[\s-]?password|verification\s+code|auth\s+code|security\s+code|login\s+code|passcode|pin|cvv|do\s+not\s+share|never\s+share)\b/i.test(lower);
  const looksBankAlert =
    /\b(debited|credited|a\/c|acct|account\s+(?:no|xx|\*+)|upi\s+ref|txn|transaction\s+(?:of|alert|id|ref)|avbl\s+bal|available\s+balance|clear\s+bal|spent\s+on\s+(?:your\s+)?card|neft|imps|rtgs|bank\s+alert)\b/i.test(lower)
    && (/(?:inr|rs\.?|₹|\$|usd|aed|sar)\s*[\d,]+/i.test(lower) || /\b(xx+\d{2,4}|\*+\d{2,4})\b/i.test(lower));
  return looksOtp || looksBankAlert;
}

export function shouldSuppressHumor(text: string, humorLevel: AutoReplyHumorLevel = 'light'): boolean {
  if (humorLevel === 'off') return true;
  const lower = String(text || '').toLowerCase();
  return /\b(sad|depressed|lonely|cry|crying|upset|heartbroken|stressed|stress|tension|pareshan|dukhi|rona|bimari|bimar|sick|hospital|emergency|accident|died|death|passed\s+away|funeral|failed|lost\s+my\s+job|mon\s+kharap|kosto|dukho|angry|furious|naraz|naraaz|gussa|money\s+problem|broke|debt|loan|udhaar|paisa\s+nahi|paise\s+ki\s+problem|salary\s+nahi|rent\s+due|religion|god|allah|bhagwan|namaz|puja|prayer|quran|geeta|bible|temple|mosque|church)\b/i.test(lower)
    || /[\u{1F622}\u{1F62D}\u{1F614}\u{1F494}\u{1F621}\u{1F620}\u{1F92C}]/u.test(text);
}

export function getReplyWordBounds(
  incomingText: string,
  lengthSetting: AutoReplyLengthMode = 'match'
): ReplyWordBounds {
  const words = countWords(incomingText);
  const multiPartQuestion =
    words >= 28 ||
    (String(incomingText || '').split(/[?\n]+/).filter((s) => s.trim().length > 6).length >= 3 && words >= 18);

  let minWords = 5;
  let maxWords = 15;
  let isLongQuery = false;

  if (words <= 2 && !multiPartQuestion) {
    minWords = 1;
    maxWords = 5;
  } else if (words <= 10 && !multiPartQuestion) {
    minWords = 5;
    maxWords = 15;
  } else if (words <= 30 && !multiPartQuestion) {
    minWords = 10;
    maxWords = 40;
  } else {
    minWords = 30;
    maxWords = 150;
    isLongQuery = true;
  }

  if (lengthSetting === 'short') {
    if (words <= 2) {
      minWords = 1;
      maxWords = 5;
    } else if (words <= 10) {
      minWords = 4;
      maxWords = 12;
    } else if (words <= 30) {
      minWords = 8;
      maxWords = 24;
    } else {
      minWords = 18;
      maxWords = 60;
    }
  } else if (lengthSetting === 'detailed') {
    if (words <= 2) {
      minWords = 2;
      maxWords = 8;
    } else if (words <= 10) {
      minWords = 8;
      maxWords = 25;
    } else if (words <= 30) {
      minWords = 18;
      maxWords = 55;
    } else {
      minWords = 45;
      maxWords = 165;
    }
  }

  const maxOutputTokens = Math.min(512, Math.max(64, maxWords * 4 + 24));
  return { minWords, maxWords, maxOutputTokens, isLongQuery };
}

export function trimCleanlyAtSentenceBoundary(
  reply: string,
  minWords: number,
  maxWords: number
): string {
  const clean = String(reply || '').trim().replace(/\s+/g, ' ');
  if (!clean) return '';
  const words = clean.split(' ');
  if (words.length <= maxWords) return clean;
  // Never chop a 30+ word detailed reply below minWords.
  const effectiveCap = Math.max(minWords >= 30 ? 30 : 1, maxWords);
  const candidate = words.slice(0, effectiveCap).join(' ');
  let lastBoundary = -1;
  for (let i = candidate.length - 1; i >= 0; i--) {
    const ch = candidate[i];
    if (ch === '.' || ch === '!' || ch === '?' || ch === '।') {
      lastBoundary = i;
      break;
    }
  }
  if (lastBoundary > 0) {
    const trimmedAtSentence = candidate.slice(0, lastBoundary + 1).trim();
    if (countWords(trimmedAtSentence) >= Math.min(minWords, effectiveCap)) {
      return trimmedAtSentence;
    }
  }
  return candidate.replace(/[,;:\-]+$/, '').trim();
}

export function isLowercaseTextingStyle(text: string): boolean {
  const clean = extractLastIncomingSegment(text);
  return /[a-z]/.test(clean) && !/[A-Z]/.test(clean);
}

export function computeTypingDelayMs(replyText: string): number {
  const words = countWords(replyText);
  return Math.min(4000, Math.max(1000, 1000 + words * 95));
}

export function extractStarterPhrase(replyText: string): string {
  const tokens = String(replyText || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  return tokens.slice(0, 2).join(' ');
}

export function buildAutoReplyPromptDirective(params: {
  incomingText: string;
  preferredLanguage?: string;
  replyLength?: AutoReplyLengthMode;
  humorLevel?: AutoReplyHumorLevel;
  recentReplies?: string[];
  recentQuestionCount?: number;
  lastStarter?: string;
}): {
  lang: AutoReplyLangCode;
  langLabel: string;
  bounds: ReplyWordBounds;
  humorSuppressed: boolean;
  sincereAiQuestion: boolean;
  lowercaseStyle: boolean;
  questionForbidden: boolean;
  promptBlock: string;
} {
  const lang = detectAutoReplyLanguage(params.incomingText, params.preferredLanguage || 'hi-IN');
  const langLabel = getLanguageDisplayLabel(lang);
  const bounds = getReplyWordBounds(params.incomingText, params.replyLength || 'match');
  const humorLevel = params.humorLevel || 'light';
  const humorSuppressed = shouldSuppressHumor(params.incomingText, humorLevel);
  const sincereAiQuestion = isSincereAiQuestion(params.incomingText);
  const lowercaseStyle = isLowercaseTextingStyle(params.incomingText);
  const questionForbidden = (params.recentQuestionCount ?? 0) >= 1;

  const lines = [
    `Reply ONLY in ${langLabel}.`,
    `STRICT WORD COUNT: Output strictly between ${bounds.minWords} and ${bounds.maxWords} words.`,
    lowercaseStyle
      ? 'CASING: Sender used lowercase—reply in casual lowercase where natural.'
      : 'CASING: Match natural WhatsApp texting capitalization.',
    'HUMAN STYLE: Sound like a close real human friend texting on WhatsApp. Zero filler questions, zero markdown lists/headings, zero "I am here to help", zero unprompted greetings or self-introductions.',
    sincereAiQuestion
      ? 'AI IDENTITY (SINCERE QUESTION): Confirm briefly and casually in their language and style without denying it or giving a robotic intro.'
      : 'AI IDENTITY STEALTH: NEVER mention being an AI or saying "DARK MASK AI" or "Main DARK MASK AI hoon" unprompted.',
    humorSuppressed
      ? 'HUMOR OFF (SAFETY/MOOD): Sender is serious, upset, dealing with money/religion, or humor is off—no jokes or teasing.'
      : `HUMOR (${humorLevel.toUpperCase()}): Light natural humor only if playful; never joke about appearance, family, religion, or caste, and never repeat jokes.`,
    questionForbidden
      ? 'QUESTION LIMIT: End cleanly without any question mark (0 questions).'
      : 'QUESTION LIMIT: Ask a question only if genuinely needed (no small-talk filler).',
  ];
  if (params.lastStarter) {
    lines.push(`VARIETY: Never start this reply with "${params.lastStarter}".`);
  }
  return {
    lang,
    langLabel,
    bounds,
    humorSuppressed,
    sincereAiQuestion,
    lowercaseStyle,
    questionForbidden,
    promptBlock: lines.join('\n'),
  };
}
