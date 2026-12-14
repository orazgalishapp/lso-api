type Locale = "ru" | "kk";

/**
 * Conversation partners for the speaking club: Асель (the AI teacher) and AI characters with
 * different accents. Every partner is an AI and says so. Accents are respectful — nobody jokes
 * about nationality, and looks are kept neutral (no costumes or stereotypes).
 *
 * Voices: `voiceId` is the ElevenLabs voice from 06 ИИ-учитель/Пробы голосов/voices.json
 * (null = not picked yet). Until speech synthesis is connected, the demo uses the browser's own
 * voices: `speechLang` picks a voice whose native language gives the accent (a Russian voice
 * reading English sounds like a Russian speaker), `voiceNames` are preferred voice names.
 */

export type PartnerLook = {
  bg: string;
  skin: string;
  hair: string;
  hairStyle: "short" | "side" | "long" | "bun" | "curly" | "bald" | "bob";
  beard?: "full" | "stubble" | "mustache";
  glasses?: boolean;
  shirt: string;
};

export type Partner = {
  id: string;
  name: Record<Locale, string> & { en: string };
  /** Country flag shown on the card. */
  flag: string;
  accent: Record<Locale, string>;
  /** One line about the character, in the student's language. */
  about: Record<Locale, string>;
  gender: "female" | "male";
  /** Where the character says they are from (English, for the greeting). */
  from: string;
  /** Who the character is — for the AI model's instructions (English). */
  persona: string;
  speechLang: string;
  voiceNames: string[];
  rate: number;
  pitch: number;
  voiceId: string | null;
  /** Drawn photo (Асель) or a generated face. */
  image?: string;
  look: PartnerLook;
};

const p = (x: Partner) => x;

export const partners: Partner[] = [
  p({
    id: "assel",
    name: { ru: "Асель", kk: "Әсель", en: "Assel" },
    flag: "🇰🇿",
    accent: { ru: "Американский английский", kk: "Американ ағылшыны" },
    about: { ru: "Ваш ИИ-учитель: спокойно, дружелюбно, понятно", kk: "Сіздің ЖИ-мұғаліміңіз: сабырлы, мейірімді, түсінікті" },
    gender: "female",
    from: "Kazakhstan",
    persona: "Assel, a warm, calm AI English teacher from Kazakhstan. Friendly, clear and encouraging.",
    speechLang: "en-US",
    voiceNames: ["Samantha", "Ava", "Allison", "Susan", "Google US English", "Microsoft Aria", "Microsoft Jenny"],
    rate: 0.92,
    pitch: 1.05,
    voiceId: "XrExE9yKIg1WjnnlVkGX",
    image: "/teachers/assel/face.jpg",
    look: { bg: "#F4EAFC", skin: "#E9B98F", hair: "#2B1D16", hairStyle: "long", shirt: "#7C5CE0" },
  }),
  p({
    id: "james",
    name: { ru: "Джеймс", kk: "Джеймс", en: "James" },
    flag: "🇬🇧",
    accent: { ru: "Британский акцент", kk: "Британ акценті" },
    about: { ru: "Вежливый лондонец, говорит чётко и не спеша", kk: "Сыпайы лондондық, анық әрі асықпай сөйлейді" },
    gender: "male",
    from: "London, the UK",
    persona: "James, a polite Londoner who speaks clearly and calmly, with a dry, gentle sense of humour.",
    speechLang: "en-GB",
    voiceNames: ["Daniel", "Arthur", "Oliver", "Google UK English Male", "Microsoft Ryan", "Microsoft George"],
    rate: 0.92,
    pitch: 0.95,
    voiceId: "onwK4e9ZLuTAKqWW03F9", // Daniel (premade, British)
    look: { bg: "#E6EEFB", skin: "#F2CDB0", hair: "#B98A4E", hairStyle: "side", shirt: "#27406B" },
  }),
  p({
    id: "emma",
    name: { ru: "Эмма", kk: "Эмма", en: "Emma" },
    flag: "🇬🇧",
    accent: { ru: "Британский акцент", kk: "Британ акценті" },
    about: { ru: "Учитель из Манчестера, любит чай и вопросы «почему?»", kk: "Манчестерлік мұғалім, шай мен «неге?» сұрағын жақсы көреді" },
    gender: "female",
    from: "Manchester, the UK",
    persona: "Emma, a friendly teacher from Manchester who loves tea and asking 'why?'.",
    speechLang: "en-GB",
    voiceNames: ["Serena", "Kate", "Martha", "Stephanie", "Google UK English Female", "Microsoft Libby", "Microsoft Sonia"],
    rate: 0.92,
    pitch: 1.05,
    voiceId: "Xb7hH8MSUJpSbSDYk0k2",
    look: { bg: "#FBE9EC", skin: "#F5D3BC", hair: "#8C3B22", hairStyle: "bob", shirt: "#3E8E7E" },
  }),
  p({
    id: "mike",
    name: { ru: "Майк", kk: "Майк", en: "Mike" },
    flag: "🇺🇸",
    accent: { ru: "Американский акцент", kk: "Американ акценті" },
    about: { ru: "Весёлый парень из Чикаго, говорит быстро и просто", kk: "Чикагодан келген көңілді жігіт, тез әрі қарапайым сөйлейді" },
    gender: "male",
    from: "Chicago, the USA",
    persona: "Mike, an easy-going guy from Chicago who keeps things simple and upbeat.",
    speechLang: "en-US",
    voiceNames: ["Alex", "Aaron", "Fred", "Tom", "Google US English", "Microsoft Guy", "Microsoft Davis"],
    rate: 0.95,
    pitch: 0.9,
    voiceId: "bIHbv24MWmeRgasZH58o", // Will (premade, American)
    look: { bg: "#E3F6EE", skin: "#8D5A3B", hair: "#1B1412", hairStyle: "curly", beard: "stubble", shirt: "#E0663A" },
  }),
  p({
    id: "dmitry",
    name: { ru: "Дмитрий", kk: "Дмитрий", en: "Dmitry" },
    flag: "🇷🇺",
    accent: { ru: "Русский акцент", kk: "Орыс акценті" },
    about: { ru: "Инженер из Новосибирска, учил английский, как и вы", kk: "Новосібірлік инженер, ағылшынды сіз сияқты үйренген" },
    gender: "male",
    from: "Novosibirsk, Russia",
    persona: "Dmitry, an engineer from Novosibirsk who learned English as an adult, just like the student. Practical and supportive.",
    speechLang: "ru-RU",
    voiceNames: ["Yuri", "Google русский", "Microsoft Dmitry", "Microsoft Pavel"],
    rate: 0.9,
    pitch: 0.95,
    voiceId: "v9e5F9pKWRDItizJqtVi",
    look: { bg: "#EEF1F6", skin: "#F0C9A8", hair: "#6B4A2E", hairStyle: "short", glasses: true, shirt: "#4B5A73" },
  }),
  p({
    id: "magomed",
    name: { ru: "Магомед", kk: "Магомед", en: "Magomed" },
    flag: "🏔️",
    accent: { ru: "Дагестанский акцент", kk: "Дағыстан акценті" },
    about: { ru: "Тренер из Махачкалы, говорит прямо и тепло", kk: "Махачқаладан келген жаттықтырушы, тура әрі жылы сөйлейді" },
    gender: "male",
    from: "Makhachkala, Dagestan",
    persona: "Magomed, a sports coach from Makhachkala in Dagestan. Direct, warm and motivating, loves the mountains and hospitality.",
    speechLang: "ru-RU",
    voiceNames: ["Yuri", "Google русский", "Microsoft Dmitry", "Microsoft Pavel"],
    rate: 0.88,
    pitch: 0.8,
    voiceId: null,
    look: { bg: "#FFF1DC", skin: "#D9A47C", hair: "#141010", hairStyle: "short", beard: "full", shirt: "#2F6B4F" },
  }),
  p({
    id: "andy",
    name: { ru: "Энди Линь", kk: "Энди Линь", en: "Andy Lin" },
    flag: "🇨🇳",
    accent: { ru: "Китайский акцент", kk: "Қытай акценті" },
    about: { ru: "Менеджер поставщика из Шэньчжэня, любит точность", kk: "Шэньчжэньдегі жеткізушінің менеджері, дәлдікті ұнатады" },
    gender: "male",
    from: "Shenzhen, China",
    persona: "Andy Lin, a supplier's sales manager from Shenzhen. Precise, polite and business-like.",
    speechLang: "zh-CN",
    voiceNames: ["Tingting", "Meijia", "Google 普通话", "Microsoft Yunxi", "Microsoft Kangkang"],
    rate: 0.9,
    pitch: 1,
    voiceId: "h1i3CVVBUuF6s46cxUGG",
    look: { bg: "#FCEBE4", skin: "#EBC59C", hair: "#121212", hairStyle: "side", glasses: true, shirt: "#C23B3B" },
  }),
  p({
    id: "akar",
    name: { ru: "Акар", kk: "Акар", en: "Akar" },
    flag: "🇮🇳",
    accent: { ru: "Индийский акцент", kk: "Үнді акценті" },
    about: { ru: "IT-рекрутер из Бангалора — потренируйте собеседование", kk: "Бангалордағы IT-рекрутер — сұхбатқа жаттығыңыз" },
    gender: "male",
    from: "Bangalore, India",
    persona: "Akar, an IT recruiter from Bangalore. Professional and friendly, likes to ask job-interview style questions.",
    speechLang: "en-IN",
    voiceNames: ["Rishi", "Google हिन्दी", "Microsoft Prabhat", "Microsoft Ravi"],
    rate: 0.95,
    pitch: 1,
    voiceId: "B1Q50blmHN9QImQwn6Gv",
    look: { bg: "#FFF4D6", skin: "#9C6644", hair: "#151010", hairStyle: "side", beard: "mustache", shirt: "#F2A93B" },
  }),
  p({
    id: "sakura",
    name: { ru: "Сакура", kk: "Сакура", en: "Sakura" },
    flag: "🇯🇵",
    accent: { ru: "Японский акцент", kk: "Жапон акценті" },
    about: { ru: "Гид по Токио, вежливая и внимательная", kk: "Токио гиді, сыпайы әрі ұқыпты" },
    gender: "female",
    from: "Tokyo, Japan",
    persona: "Sakura, a tour guide in Tokyo. Polite, attentive and curious about other cultures.",
    speechLang: "ja-JP",
    voiceNames: ["Kyoko", "O-ren", "Google 日本語", "Microsoft Nanami", "Microsoft Haruka"],
    rate: 0.9,
    pitch: 1.1,
    voiceId: "HBr48ROZd1B2dv74C8bN",
    look: { bg: "#FDE8F1", skin: "#F3D2B5", hair: "#1A1418", hairStyle: "bun", shirt: "#E86C9A" },
  }),
  p({
    id: "ken",
    name: { ru: "Кен", kk: "Кен", en: "Ken" },
    flag: "🇰🇷",
    accent: { ru: "Корейский акцент", kk: "Корей акценті" },
    about: { ru: "Бизнес-партнёр из Сеула, деловой и дружелюбный", kk: "Сеулдағы бизнес-серіктес, іскер әрі мейірімді" },
    gender: "male",
    from: "Seoul, South Korea",
    persona: "Ken, a business partner from Seoul. Business-like, friendly and punctual.",
    speechLang: "ko-KR",
    voiceNames: ["Yuna", "Google 한국의", "Microsoft InJoon", "Microsoft Heami"],
    rate: 0.92,
    pitch: 0.95,
    voiceId: "wstmCVSVzHzNM3bbwPQw",
    look: { bg: "#E8F0FE", skin: "#EFCFAE", hair: "#16161C", hairStyle: "short", shirt: "#1F2937" },
  }),
  p({
    id: "saleh",
    name: { ru: "Салех", kk: "Салех", en: "Saleh" },
    flag: "🇦🇪",
    accent: { ru: "Арабский акцент", kk: "Араб акценті" },
    about: { ru: "Сотрудник аэропорта Дубая, поможет в поездке", kk: "Дубай әуежайының қызметкері, сапарда көмектеседі" },
    gender: "male",
    from: "Dubai, the UAE",
    persona: "Saleh, a helpful Dubai airport employee who loves travel stories.",
    speechLang: "ar-SA",
    voiceNames: ["Maged", "Majed", "Google العربية", "Microsoft Hamed", "Microsoft Naayf"],
    rate: 0.9,
    pitch: 0.9,
    voiceId: "0pU6CHCsYfSw5Jdz8OMQ",
    look: { bg: "#F1EFE6", skin: "#B5835A", hair: "#1C1512", hairStyle: "short", beard: "full", shirt: "#5B7C99" },
  }),
  p({
    id: "jose",
    name: { ru: "Хосе", kk: "Хосе", en: "José" },
    flag: "🇪🇸",
    accent: { ru: "Испанский акцент", kk: "Испан акценті" },
    about: { ru: "Администратор отеля в Барселоне, всегда улыбается", kk: "Барселонадағы қонақүй әкімшісі, үнемі күліп жүреді" },
    gender: "male",
    from: "Barcelona, Spain",
    persona: "José, a hotel receptionist in Barcelona who is always smiling and loves football and food.",
    speechLang: "es-ES",
    voiceNames: ["Jorge", "Diego", "Google español", "Microsoft Alvaro", "Microsoft Pablo"],
    rate: 0.95,
    pitch: 0.95,
    voiceId: "Lrd8QHYUxHOQgV6Kbgy4",
    look: { bg: "#FFF0E0", skin: "#D7A274", hair: "#2A1A12", hairStyle: "curly", beard: "stubble", shirt: "#D9480F" },
  }),
  p({
    id: "antoine",
    name: { ru: "Антуан", kk: "Антуан", en: "Antoine" },
    flag: "🇫🇷",
    accent: { ru: "Французский акцент", kk: "Француз акценті" },
    about: { ru: "Бариста из Парижа, любит поговорить о еде", kk: "Париждік бариста, тамақ туралы сөйлескенді ұнатады" },
    gender: "male",
    from: "Paris, France",
    persona: "Antoine, a barista in Paris who loves to talk about food and coffee.",
    speechLang: "fr-FR",
    voiceNames: ["Thomas", "Google français", "Microsoft Henri", "Microsoft Paul"],
    rate: 0.92,
    pitch: 1,
    voiceId: "xTZlmU8dKXdyk4XGYGFg",
    look: { bg: "#E9EEF9", skin: "#EFC7A5", hair: "#3B2A20", hairStyle: "side", beard: "stubble", shirt: "#2B4C8C" },
  }),
  p({
    id: "ran",
    name: { ru: "Ран", kk: "Ран", en: "Ran" },
    flag: "🇵🇭",
    accent: { ru: "Филиппинский акцент", kk: "Филиппин акценті" },
    about: { ru: "Оператор службы поддержки из Манилы, терпеливый", kk: "Маниладағы қолдау қызметінің операторы, шыдамды" },
    gender: "male",
    from: "Manila, the Philippines",
    persona: "Ran, a patient customer-support agent from Manila.",
    speechLang: "fil-PH",
    voiceNames: ["Google Filipino", "Microsoft Angelo", "Microsoft Blessica"],
    rate: 0.95,
    pitch: 1,
    voiceId: "Z7waMujh537KStREwfTf",
    look: { bg: "#E4F4F7", skin: "#B98458", hair: "#17110E", hairStyle: "short", shirt: "#1E88A8" },
  }),
  p({
    id: "charlie",
    name: { ru: "Чарли", kk: "Чарли", en: "Charlie" },
    flag: "🇦🇺",
    accent: { ru: "Австралийский акцент", kk: "Австралия акценті" },
    about: { ru: "Сёрфер из Сиднея, всё упрощает и шутит", kk: "Сиднейлік сёрфер, бәрін жеңілдетіп, әзілдейді" },
    gender: "male",
    from: "Sydney, Australia",
    persona: "Charlie, a relaxed surfer from Sydney who simplifies everything and jokes kindly.",
    speechLang: "en-AU",
    voiceNames: ["Lee", "Gordon", "Google UK English Male", "Microsoft William"],
    rate: 0.95,
    pitch: 0.95,
    voiceId: "IKne3meq5aSn9XLyUdCD",
    look: { bg: "#FFF6D9", skin: "#EDC3A0", hair: "#D9A441", hairStyle: "curly", shirt: "#2E9E6A" },
  }),
];

export const DEFAULT_PARTNER = "assel";
export const getPartner = (id: string | undefined) => partners.find((x) => x.id === id) ?? partners[0];
