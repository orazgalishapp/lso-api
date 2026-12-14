import type { L10n } from "../games/types.js";
import type { Story, StoryFormat } from "./types.js";

/**
 * Built-in stories: one per format. Work without an AI key (demo) and show the AI what a finished
 * story looks like. ⚠️ Kazakh text is a draft — needs a native speaker's review.
 */

const t = (ru: string, kk: string): L10n => ({ ru, kk });

const classic: Story = {
  format: "classic",
  topic: "Past Perfect",
  level: "B1",
  title: "The Coffee Cup on Abay Avenue",
  rule: t(
    "Past Perfect (had + 3-я форма) — то, что случилось ДО другого момента в прошлом.",
    "Past Perfect (had + 3-ші форма) — өткендегі басқа сәттен БҰРЫН болған іс.",
  ),
  chapter: 1,
  passport: {
    characters: ["Detective Dana Serikova", "Marat, the café owner", "a quiet young man in a grey coat"],
    setting: "A small café on Abay Avenue, Almaty, early on a winter morning",
    summary: "Someone stole the café's money box at night. Dana noticed that the thief had made coffee before escaping, so he knew the café well. The story ends with Dana looking at the man in the grey coat.",
  },
  blocks: [
    { type: "p", text: "When Detective Dana Serikova arrived at the café on Abay Avenue, the thief [[had]] already [[escaped]]. Marat, the owner, was standing at the door in his pyjamas." },
    { type: "p", text: "“I [[had locked]] everything before I went home,” he said. “But this morning the door was open, and the money box was gone.”" },
    { type: "note", text: t("Сначала Марат закрыл дверь, потом ушёл домой. Более раннее действие — had locked.", "Алдымен Марат есікті жапты, сосын үйге кетті. Ертерек болған іс — had locked.") },
    { type: "p", text: "Dana walked around the room. Nobody [[had broken]] the window. On the table there was a cup of coffee. It was still warm." },
    { type: "p", text: "“Did you make this coffee?” she asked. “No,” said Marat. “I [[had cleaned]] all the cups before I left.”" },
    { type: "note", text: t("Чашки помыли ДО ухода — поэтому had cleaned, а не cleaned.", "Шыныаяқтар кетер АЛДЫНДА жуылған — сондықтан cleaned емес, had cleaned.") },
    { type: "p", text: "Dana smiled. So the thief [[had made]] himself a coffee before he took the money. He [[had found]] the coffee machine in the dark. He knew this café very well." },
    { type: "p", text: "Just then a quiet young man in a grey coat came in. “Good morning,” he said. “Is the café open? I [[had planned]] to have breakfast here.” Dana looked at his hands. They smelled of coffee." },
  ],
  glossary: [
    { word: "escaped", ru: "сбежал", kk: "қашып кетті" },
    { word: "pyjamas", ru: "пижама", kk: "пижама" },
    { word: "money box", ru: "касса, денежный ящик", kk: "ақша жәшігі" },
    { word: "smelled", ru: "пахли", kk: "иіс шықты" },
  ],
  questions: [
    { q: "Why was the door open in the morning?", options: ["Marat forgot to lock it", "Someone had opened it at night", "Dana opened it"], answer: 1, why: t("Марат закрыл дверь, но ночью вор её открыл.", "Марат есікті жапқан, бірақ түнде ұры оны ашқан.") },
    { q: "What did Dana understand from the warm coffee?", options: ["Marat had drunk it", "The thief knew the café well", "The café opened early"], answer: 1, why: t("Вор нашёл кофемашину в темноте — значит, хорошо знал кафе.", "Ұры кофе машинасын қараңғыда тапқан — демек, кафені жақсы білген.") },
    { q: "“I had cleaned all the cups before I left.” What happened first?", options: ["He left", "He cleaned the cups"], answer: 1, why: t("had cleaned — раньше, чем left.", "had cleaned — left-тен бұрын.") },
  ],
};

const fairytale: Story = {
  format: "fairytale",
  topic: "Articles: a, an, the",
  level: "A2",
  title: "Three Sisters: A, An and The",
  rule: t(
    "a / an — «какой-то, один из многих», впервые упоминаем (an — перед гласным звуком). the — «тот самый», уже знаем, о чём речь.",
    "a / an — «қайсыбір, көптің бірі», алғаш айтамыз (an — дауысты дыбыстың алдында). the — «дәл сол», не туралы екенін білеміз.",
  ),
  chapter: 1,
  passport: {
    characters: ["A, the youngest sister", "An, the middle sister", "The, the oldest sister", "the King of Nouns"],
    setting: "The Kingdom of Nouns, where every noun needs a helper",
    summary: "The three article sisters learned their jobs: A and An introduce new things, The points to things everybody already knows. A new noun, 'umbrella', arrived and chose An.",
  },
  blocks: [
    { type: "p", text: "Once upon a time, in the Kingdom of Nouns, lived three sisters: little A, clever An and wise The. Their job was to walk in front of nouns and help them." },
    { type: "p", text: "One day [[a]] stranger came to the castle. Nobody knew him. Little A ran to him first. “I always meet new things,” she said. “I say: [[a]] stranger, [[a]] horse, [[a]] dream.”" },
    { type: "note", text: t("Впервые видим и не знаем, кто это → a.", "Алғаш көріп тұрмыз, кім екенін білмейміз → a.") },
    { type: "p", text: "Then [[an]] old owl flew in. A wanted to help, but she could not say “a old owl” — it was too hard. So An stepped forward. “I help when the next sound is a, e, i, o, u: [[an]] owl, [[an]] apple, [[an]] hour.”" },
    { type: "note", text: t("an — перед гласным ЗВУКОМ: an hour (h не читается), но a university (звук «ю»).", "an — дауысты ДЫБЫС алдында: an hour (h оқылмайды), бірақ a university («ю» дыбысы).") },
    { type: "p", text: "The next morning everybody talked about the visitors. Now wise The spoke: “Yesterday we met a stranger and an owl. Today they are not new. Today we say [[the]] stranger and [[the]] owl — everybody knows which ones.”" },
    { type: "p", text: "[[The]] King of Nouns laughed. “There is only one king here, so I always walk with The.” And from that day, A and An welcomed every new noun, and The guarded every noun that everybody already knew." },
    { type: "p", text: "In the evening [[an]] umbrella knocked on the gate. “Who will help me?” it asked. And clever An smiled." },
  ],
  glossary: [
    { word: "stranger", ru: "незнакомец", kk: "бейтаныс адам" },
    { word: "owl", ru: "сова", kk: "үкі" },
    { word: "guarded", ru: "охраняла", kk: "күзетті" },
    { word: "gate", ru: "ворота", kk: "қақпа" },
  ],
  questions: [
    { q: "Which sister helps nouns that we meet for the first time and that start with a consonant sound?", options: ["A", "An", "The"], answer: 0, why: t("Новое + согласный звук → a.", "Жаңа + дауыссыз дыбыс → a.") },
    { q: "Why did the stranger become “the stranger” the next day?", options: ["He became a king", "Everybody already knew him", "He was old"], answer: 1, why: t("Уже знаем, о ком речь → the.", "Кім туралы екенін білеміз → the.") },
    { q: "Which is correct?", options: ["a hour", "an hour", "the an hour"], answer: 1, why: t("В hour h не читается, слово начинается с гласного звука → an.", "hour сөзінде h оқылмайды, дауысты дыбыстан басталады → an.") },
  ],
};

const metaphor: Story = {
  format: "metaphor",
  topic: "Third Conditional",
  level: "B1",
  title: "The Watch That Remembered",
  rule: t(
    "Third Conditional: If + had + 3-я форма, … would have + 3-я форма — о прошлом, которое уже нельзя изменить («если бы тогда…»).",
    "Third Conditional: If + had + 3-ші форма, … would have + 3-ші форма — енді өзгерту мүмкін емес өткен туралы («егер сонда…»).",
  ),
  chapter: 1,
  passport: {
    characters: ["Aliya, a young architect", "an old watchmaker in the Green Bazaar", "Timur, Aliya's old classmate"],
    setting: "Almaty — the Green Bazaar and a bus stop on Furmanov Street",
    summary: "Aliya got a watch that shows how the past could have been different. She saw that if she had caught the earlier bus, she would have met Timur. At the end she decides to stop looking back and calls him.",
  },
  blocks: [
    { type: "p", text: "In a tiny shop in the Green Bazaar, an old watchmaker gave Aliya a strange silver watch. “This watch shows the past that never happened,” he said. “Turn it back, and you will see your ‘if’.”" },
    { type: "p", text: "That evening Aliya missed her bus. She turned the watch back ten minutes. The world became grey and quiet, and she saw herself at the bus stop. “If I [[had left]] the office earlier,” she heard her own voice, “I [[would have caught]] the bus.”" },
    { type: "note", text: t("Это прошлое уже случилось — она НЕ ушла раньше. Часы показывают нереальное прошлое → If + had left, would have caught.", "Бұл өткен болып қойды — ол ерте КЕТПЕДІ. Сағат шынайы емес өткенді көрсетеді → If + had left, would have caught.") },
    { type: "p", text: "In the grey world the bus stopped, and a tall man got off. It was Timur, her best friend from school. She had not seen him for ten years. “If I [[had been]] on that bus,” Aliya whispered, “I [[would have met]] him.”" },
    { type: "p", text: "She turned the watch again and again. If she [[had studied]] music, she [[would have become]] a singer. If she [[had moved]] to London, she [[would have lived]] near the river. Every “if” was beautiful, but every “if” was grey." },
    { type: "note", text: t("Каждое «если бы» — про прошлое, которое уже не изменить. Поэтому часы показывают его серым.", "Әр «егер» — енді өзгертуге болмайтын өткен туралы. Сондықтан сағат оны сұр түспен көрсетеді.") },
    { type: "p", text: "Then Aliya understood. The watch could only show the past. It could not change it. She took off the watch, opened her phone and found Timur's name. The real world was full of colour again." },
  ],
  glossary: [
    { word: "watchmaker", ru: "часовщик", kk: "сағатшы" },
    { word: "whispered", ru: "прошептала", kk: "сыбырлады" },
    { word: "silver", ru: "серебряный", kk: "күміс" },
    { word: "colour", ru: "цвет", kk: "түс" },
  ],
  questions: [
    { q: "Did Aliya catch the bus?", options: ["Yes", "No"], answer: 1, why: t("If I had left earlier, I would have caught… — значит, в реальности она НЕ успела.", "If I had left earlier, I would have caught… — демек, шын мәнінде ол ҮЛГЕРМЕДІ.") },
    { q: "Why is the world in the watch grey?", options: ["It is winter", "It shows a past that didn't happen", "Aliya is tired"], answer: 1, why: t("Третье условное — нереальное прошлое.", "Үшінші шартты — шынайы емес өткен.") },
    { q: "Choose the correct sentence.", options: ["If I had studied music, I would have become a singer.", "If I studied music, I would have become a singer.", "If I had studied music, I will become a singer."], answer: 0, why: t("Обе части про прошлое: had studied + would have become.", "Екі бөлігі де өткен туралы: had studied + would have become.") },
  ],
};

const branching: Story = {
  format: "branching",
  topic: "Present Perfect vs Past Simple",
  level: "A2",
  title: "Aidos and the Big Report",
  rule: t(
    "Present Perfect (have + 3-я форма) — результат важен сейчас, время не указано. Past Simple — законченное действие с точным временем (yesterday, at 5).",
    "Present Perfect (have + 3-ші форма) — нәтиже қазір маңызды, уақыт айтылмайды. Past Simple — нақты уақыты бар аяқталған іс (yesterday, at 5).",
  ),
  chapter: 1,
  passport: {
    characters: ["Aidos, a manager at a bank in Astana", "Mrs Bekova, his boss", "Nurlan, his colleague"],
    setting: "A bank office in Astana on a busy Monday",
    summary: "Aidos had to finish a big report. With the right grammar he told his boss it was ready and got praise. The boss invited him to present it to the director tomorrow.",
  },
  blocks: [
    { type: "p", text: "It was Monday morning in Astana. Aidos worked at a big bank, and today his boss, Mrs Bekova, needed the quarterly report. Aidos [[has worked]] on it for two weeks." },
    {
      type: "choice",
      prompt: "Mrs Bekova opened the door. “Aidos, is the report ready?” — “Yes! I ___ it.”",
      options: [
        { text: "have finished", correct: true, outcome: "“I [[have finished]] it.” Mrs Bekova smiled: “Great! Send it to me now.”", why: t("Результат сейчас (отчёт готов), время не названо → have finished.", "Нәтиже қазір (есеп дайын), уақыт айтылмаған → have finished.") },
        { text: "finished last year", correct: false, outcome: "“I finished it last year.” Mrs Bekova looked at him strangely: “Last year? But this is this year's report!”", why: t("Past Simple с last year значит «давно, в прошлом году» — смысл совсем другой.", "Past Simple мен last year «өткен жылы, баяғыда» дегенді білдіреді — мағына мүлдем басқа.") },
        { text: "am finishing", correct: false, outcome: "“I am finishing it.” Mrs Bekova sighed: “So it isn't ready. I will wait…” She waited all day.", why: t("am finishing — «доделываю прямо сейчас», то есть ещё НЕ готово.", "am finishing — «қазір бітіріп жатырмын», яғни әлі дайын ЕМЕС.") },
      ],
    },
    { type: "p", text: "Aidos sent the report. Ten minutes later his colleague Nurlan came in. “Hey, [[have]] you ever [[presented]] a report to the director?”" },
    {
      type: "choice",
      prompt: "“Yes, I ___ to the director once, in 2023.”",
      options: [
        { text: "spoke", correct: true, outcome: "“Yes, I spoke to the director once, in 2023. It was scary!” Nurlan laughed. “Well, get ready to do it again.”", why: t("Есть точное время (in 2023) → Past Simple: spoke.", "Нақты уақыт бар (in 2023) → Past Simple: spoke.") },
        { text: "have spoken", correct: false, outcome: "“I have spoken to the director once, in 2023.” Nurlan frowned: “You mean in 2023? Then say ‘spoke’ — the time is finished.”", why: t("С точным временем (in 2023) Present Perfect не используют.", "Нақты уақытпен (in 2023) Present Perfect қолданылмайды.") },
        { text: "speak", correct: false, outcome: "“I speak to the director once, in 2023.” Nurlan was confused: “Every time? In 2023? Which one?”", why: t("speak — настоящее время, а речь о прошлом.", "speak — осы шақ, ал әңгіме өткен туралы.") },
      ],
    },
    { type: "p", text: "In the afternoon Mrs Bekova called Aidos. “I [[have read]] your report. It is excellent. Tomorrow you will present it to the director.” Aidos smiled. He [[has]] never [[felt]] so proud." },
  ],
  glossary: [
    { word: "quarterly", ru: "квартальный", kk: "тоқсандық" },
    { word: "sighed", ru: "вздохнула", kk: "күрсінді" },
    { word: "frowned", ru: "нахмурился", kk: "қабағын түйді" },
    { word: "proud", ru: "гордый", kk: "мақтан тұтатын" },
  ],
  questions: [
    { q: "Why did Aidos say “I have finished it”?", options: ["The result is important now", "He finished it last year", "He is still working"], answer: 0, why: t("Отчёт готов сейчас — результат → Present Perfect.", "Есеп қазір дайын — нәтиже → Present Perfect.") },
    { q: "What will Aidos do tomorrow?", options: ["Write a new report", "Present the report to the director", "Go on holiday"], answer: 1, why: t("Начальница сказала: Tomorrow you will present it to the director.", "Бастық айтты: Tomorrow you will present it to the director.") },
    { q: "Choose the correct sentence.", options: ["I have met the director yesterday.", "I met the director yesterday.", "I meet the director yesterday."], answer: 1, why: t("yesterday → Past Simple.", "yesterday → Past Simple.") },
  ],
};

const messenger: Story = {
  format: "messenger",
  topic: "Present Continuous for future plans",
  level: "A2",
  title: "Saturday Plans",
  rule: t(
    "Present Continuous (am / is / are + -ing) — для планов, о которых уже договорились: I'm meeting Aliya at 7.",
    "Present Continuous (am / is / are + -ing) — келісіп қойған жоспарлар үшін: I'm meeting Aliya at 7.",
  ),
  chapter: 1,
  passport: {
    characters: ["Dana", "Aliya, Dana's friend", "Erlan, Aliya's brother"],
    setting: "A group chat on Friday evening, Almaty",
    summary: "Dana and Aliya made plans for Saturday: the cinema at 7 and dinner after. Aliya's brother Erlan joined the chat and invited himself. The story ends with a surprise: Erlan has already bought tickets for everyone.",
  },
  blocks: [
    { type: "p", text: "Friday, 21:40. Dana opens WhatsApp." },
    { type: "msg", from: "Dana", me: true, text: "Hi! What [[are]] you [[doing]] tomorrow? 🙂" },
    { type: "msg", from: "Aliya", text: "In the morning I[['m visiting]] my grandmother. But in the evening I'm free!" },
    { type: "note", text: t("Не «сейчас», а завтра: план уже решён → Present Continuous для будущего.", "«Қазір» емес, ертең: жоспар шешілген → болашақ үшін Present Continuous.") },
    { type: "msg", from: "Dana", me: true, text: "Great! I[['m going]] to the cinema at 7. The new Kazakh comedy. Come with me!" },
    { type: "msg", from: "Aliya", text: "Yes!! And after the film? Are we [[having]] dinner?" },
    { type: "msg", from: "Dana", me: true, text: "Sure. My cousin [['s working]] at a new café on Dostyk. She can give us a table." },
    { type: "note", text: t("Работает там сейчас, в этот период — тоже Continuous, но уже «настоящее».", "Қазір, осы кезеңде сонда жұмыс істейді — бұл да Continuous, бірақ «осы шақ».") },
    { type: "msg", from: "Erlan", text: "Hey, I'm Aliya's brother 😄 She showed me this chat. Can I come too?" },
    { type: "msg", from: "Aliya", text: "Erlan!! Stop reading my phone 😂" },
    { type: "msg", from: "Erlan", text: "Too late. I[['m buying]] the tickets right now. Three tickets, row 5. You're welcome!" },
    { type: "msg", from: "Dana", me: true, text: "Haha OK! So we[['re meeting]] at 6:45 at the cinema. Don't be late!" },
  ],
  glossary: [
    { word: "cousin", ru: "двоюродная сестра", kk: "немере апа / қарындас" },
    { word: "row", ru: "ряд", kk: "қатар" },
    { word: "You're welcome", ru: "Пожалуйста (не за что)", kk: "Оқасы жоқ" },
  ],
  questions: [
    { q: "What is Aliya doing tomorrow morning?", options: ["Going to the cinema", "Visiting her grandmother", "Working at a café"], answer: 1, why: t("In the morning I'm visiting my grandmother.", "In the morning I'm visiting my grandmother.") },
    { q: "“I'm going to the cinema at 7.” When is this?", options: ["Right now", "Tomorrow — it is a plan", "Every day"], answer: 1, why: t("Present Continuous + время в будущем = договорённый план.", "Present Continuous + болашақ уақыт = келісілген жоспар.") },
    { q: "When are they meeting?", options: ["At 6:45", "At 7:00", "At 21:40"], answer: 0, why: t("So we're meeting at 6:45 at the cinema.", "So we're meeting at 6:45 at the cinema.") },
  ],
};

const mystery: Story = {
  format: "mystery",
  topic: "Past Continuous vs Past Simple",
  level: "B1",
  title: "The Night of the Broken Window",
  rule: t(
    "Past Continuous (was / were + -ing) — длительный фон в прошлом; Past Simple — короткое событие, которое его прервало: I was sleeping when the window broke.",
    "Past Continuous (was / were + -ing) — өткендегі ұзақ фон; Past Simple — оны бөлген қысқа оқиға: I was sleeping when the window broke.",
  ),
  chapter: 1,
  passport: {
    characters: ["Inspector Nurlan Abenov", "Mr Kasymov, the museum guard", "Saule, the cleaner"],
    setting: "A small history museum in Shymkent, on a stormy night",
    summary: "A gold cup disappeared from the museum. The guard said he heard the window break and ran to the hall, but he also said “I was standing next to the glass case” when the window broke — so he was already in the hall. Inspector Abenov caught him with the grammar clue.",
  },
  blocks: [
    { type: "p", text: "At 6 a.m. Inspector Nurlan Abenov arrived at the history museum in Shymkent. The gold cup of the khan was gone, and the window in the main hall was broken." },
    { type: "p", text: "Saule, the cleaner, spoke first. “I [[was cleaning]] the office on the second floor when I [[heard]] a loud noise. I [[was]] still [[holding]] my mop when I came down.”" },
    { type: "p", text: "Then the guard, Mr Kasymov, told his story. “I [[was watching]] the football on TV in my room. When the window [[broke]], I [[ran]] to the hall. The thief [[was]] already [[climbing]] out.”" },
    { type: "note", text: t("Длинный фон (was watching) прервало короткое событие (broke). Запомните, кто что говорит — это важно.", "Ұзақ фонды (was watching) қысқа оқиға (broke) бөлді. Кім не айтқанын есте сақтаңыз — бұл маңызды.") },
    { type: "p", text: "The inspector wrote everything down. Then he asked again: “Mr Kasymov, where were you when the window broke?” — “I told you. When the window [[broke]], I [[was standing]] next to the glass case.”" },
    { type: "p", text: "Inspector Abenov closed his notebook. “Thank you. Saule, you can go home. Mr Kasymov — please stay. We need to talk about the gold cup.”" },
  ],
  glossary: [
    { word: "khan", ru: "хан", kk: "хан" },
    { word: "mop", ru: "швабра", kk: "еден жуғыш" },
    { word: "glass case", ru: "стеклянная витрина", kk: "шыны витрина" },
    { word: "climbing", ru: "вылезал, карабкался", kk: "өрмелеп шығып жатқан" },
  ],
  questions: [
    { q: "What was Saule doing when she heard the noise?", options: ["Watching football", "Cleaning the office", "Sleeping"], answer: 1, why: t("I was cleaning the office … when I heard a loud noise.", "I was cleaning the office … when I heard a loud noise.") },
    { q: "Where did the guard say he was the first time?", options: ["In his room, watching TV", "In the main hall", "On the second floor"], answer: 0, why: t("I was watching the football on TV in my room.", "I was watching the football on TV in my room.") },
    {
      q: "What was the grammar clue?",
      options: [
        "He said “I was standing next to the glass case” when the window broke — so he was already in the hall",
        "He said “I was watching” — so he was a football fan",
        "Saule said “I heard” — so she was the thief",
      ],
      answer: 0,
      why: t(
        "Сначала: I was watching TV — он был в комнате. Потом: When the window broke, I was standing next to the glass case. Past Continuous показывает, что он УЖЕ стоял у витрины в момент удара — то есть был в зале до того, как разбилось окно.",
        "Алдымен: I was watching TV — ол бөлмеде болған. Кейін: When the window broke, I was standing next to the glass case. Past Continuous ол соққы сәтінде витрина жанында ӘЛДЕҚАШАН тұрғанын көрсетеді — яғни терезе сынғанға дейін залда болған.",
      ),
    },
  ],
};

export const STORY_SAMPLES: Record<StoryFormat, Story> = { classic, fairytale, metaphor, branching, messenger, mystery };
