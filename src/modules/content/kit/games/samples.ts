import type { SceneId } from "./scenes/index.js";
import type { AnyGame, Game, L10n, SceneRound, TemplateId } from "./types.js";

/**
 * Built-in games: one per template, written by hand. They work without an AI key (demo), and the
 * methodologist can later replace or extend them with checked games from the library.
 * ⚠️ Kazakh text is a draft — needs a native speaker's review (same as in the vault).
 */

const tip = (ru: string, kk: string): L10n => ({ ru, kk });

const builder: Game<"builder"> = {
  template: "builder",
  topic: "Questions with do / does",
  level: "A2",
  rule: tip(
    "Вопрос в Present Simple: Do / Does + кто + глагол? После does глагол без -s.",
    "Present Simple сұрағы: Do / Does + кім + етістік? Does-тан кейін етістік -s-сыз.",
  ),
  stages: [
    {
      rounds: [
        { prompt: tip("Ты живёшь в Алматы?", "Сен Алматыда тұрасың ба?"), tiles: ["Do", "you", "live", "in Almaty?"], tip: tip("Вопрос начинается с Do, потом you.", "Сұрақ Do-дан басталады, сосын you.") },
        { prompt: tip("Где ты работаешь?", "Сен қайда жұмыс істейсің?"), tiles: ["Where", "do", "you", "work?"], tip: tip("Вопросительное слово → do → you → глагол.", "Сұрау сөзі → do → you → етістік.") },
      ],
    },
    {
      rounds: [
        { prompt: tip("Она говорит по-английски?", "Ол ағылшынша сөйлей ме?"), tiles: ["Does", "she", "speak", "English?"], tip: tip("С she / he / it — does, а не do.", "she / he / it-пен — do емес, does.") },
        { prompt: tip("Что твой брат делает по выходным?", "Інің демалыста не істейді?"), tiles: ["What", "does", "your brother", "do", "at weekends?"], tip: tip("What + does + кто + do — второй do здесь глагол «делать».", "What + does + кім + do — екінші do мұнда «істеу» етістігі.") },
      ],
    },
    {
      rounds: [
        { prompt: tip("Он работает в банке?", "Ол банкте жұмыс істей ме?"), tiles: ["Does", "he", "work", "in a bank?"], extra: ["works"], tip: tip("После does глагол без -s: does he work, не works.", "Does-тан кейін етістік -s-сыз: does he work, works емес.") },
        { prompt: tip("Где ты живёшь?", "Сен қайда тұрасың?"), tiles: ["Where", "do", "you", "live?"], extra: ["are"], tip: tip("С обычным глаголом нужен do, а не are: Where do you live?", "Қарапайым етістікпен are емес, do керек: Where do you live?") },
      ],
    },
    {
      rounds: [
        { prompt: tip("Сколько стоит этот телефон?", "Бұл телефон қанша тұрады?"), tiles: ["How much", "does", "this phone", "cost?"], extra: ["costs", "is"], tip: tip("this phone = it → does, глагол cost без -s.", "this phone = it → does, cost етістігі -s-сыз.") },
        { prompt: tip("Когда начинаются твои уроки?", "Сабақтарың қашан басталады?"), tiles: ["When", "do", "your lessons", "start?"], extra: ["does"], tip: tip("your lessons — это они (they), поэтому do.", "your lessons — олар (they), сондықтан do.") },
        { prompt: tip("Твоя мама любит кофе?", "Анаң кофе ұнатады ма?"), tiles: ["Does", "your mother", "like", "coffee?"], extra: ["likes"], tip: tip("your mother = she → Does … like.", "your mother = she → Does … like.") },
      ],
    },
  ],
};

const timeline: Game<"timeline"> = {
  template: "timeline",
  topic: "Past Perfect",
  level: "B1",
  rule: tip(
    "Past Perfect (had + 3-я форма) — «прошлое в прошлом»: что случилось ДО другого момента в прошлом.",
    "Past Perfect (had + 3-ші форма) — «өткеннің өткені»: өткендегі басқа сәттен БҰРЫН болған іс.",
  ),
  stages: [
    {
      rounds: [
        { sentence: "When I arrived at the station, the train had already left.", events: ["the train left", "I arrived at the station"], tip: tip("had left — раньше: поезд ушёл до того, как вы пришли.", "had left — бұрын: сіз келгенге дейін пойыз кетіп қалған.") },
        { sentence: "She had cooked dinner before her husband came home.", events: ["she cooked dinner", "her husband came home"], tip: tip("had cooked — первое действие, came — второе.", "had cooked — бірінші іс, came — екінші.") },
      ],
    },
    {
      rounds: [
        { sentence: "I couldn't pay because I had lost my card.", events: ["I lost my card", "I couldn't pay"], tip: tip("Причина в Past Perfect случилась раньше результата.", "Past Perfect-тегі себеп нәтижеден бұрын болған.") },
        { sentence: "By the time the film started, we had bought popcorn.", events: ["we bought popcorn", "the film started"], tip: tip("By the time + Past Simple, а Past Perfect — то, что успели раньше.", "By the time + Past Simple, ал Past Perfect — ертерек үлгерген іс.") },
      ],
    },
    {
      rounds: [
        { sentence: "When the guests came, we cooked dinner.", events: ["the guests came", "we cooked dinner"], tip: tip("Ловушка: здесь оба глагола в Past Simple — значит, по порядку: гости пришли, потом готовили.", "Тұзақ: екі етістік те Past Simple — ретімен: қонақтар келді, сосын тамақ пісірдік.") },
        { sentence: "When the guests came, we had cooked dinner.", events: ["we cooked dinner", "the guests came"], tip: tip("had cooked — ужин был готов ДО прихода гостей.", "had cooked — кешкі ас қонақтар келгенге ДЕЙІН дайын болған.") },
      ],
    },
    {
      rounds: [
        { sentence: "After he had finished university, he moved to Astana and found a job.", events: ["he finished university", "he moved to Astana", "he found a job"], tip: tip("had finished — самое раннее; потом Past Simple по порядку.", "had finished — ең ертесі; сосын Past Simple ретімен.") },
        { sentence: "When I got home, I realised that I had left my keys at work.", events: ["I left my keys at work", "I got home", "I realised"], tip: tip("Ключи оставили раньше всего — had left.", "Кілтті бәрінен бұрын қалдырған — had left.") },
        { sentence: "The lesson had already begun when Dana found the room.", events: ["the lesson began", "Dana found the room"], tip: tip("had begun — урок начался раньше, чем Дана нашла класс.", "had begun — Дана сыныпты тапқанға дейін сабақ басталып кеткен.") },
      ],
    },
  ],
};

const detective: Game<"detective"> = {
  template: "detective",
  topic: "Typical mistakes of Kazakh and Russian speakers",
  level: "A2",
  rule: tip(
    "Ищите то, чего нет в русском и казахском: am / is / are, артикли, -s после he / she, do в вопросах.",
    "Орыс және қазақ тілінде жоқ нәрсені іздеңіз: am / is / are, артикльдер, he / she-дан кейін -s, сұрақтағы do.",
  ),
  stages: [
    {
      rounds: [
        { text: "I {from|am from} Kazakhstan.", tip: tip("Нужен глагол am: I am from…", "am етістігі керек: I am from…") },
        { text: "She {work|works} in a hospital.", tip: tip("После she к глаголу добавляем -s.", "she-дан кейін етістікке -s қосамыз.") },
      ],
    },
    {
      rounds: [
        { text: "My brother is {engineer|an engineer}. He {like|likes} his job.", tip: tip("Перед профессией a / an; he → likes.", "Мамандық алдында a / an; he → likes.") },
        { text: "Where {you live|do you live}? I live in Almaty.", tip: tip("В вопросе нужен do: Where do you live?", "Сұрақта do керек: Where do you live?") },
      ],
    },
    {
      rounds: [
        { text: "Yesterday I {go|went} to {the |}work by bus and {meet|met} my friend.", tip: tip("Yesterday → прошедшее время; to work без the.", "Yesterday → өткен шақ; to work the-сыз.") },
        { text: "I {am agree|agree} with you. This film is very {interested|interesting}.", tip: tip("agree — глагол, am не нужен; фильм interesting, а вам interested.", "agree — етістік, am керек емес; фильм interesting, ал сіз interested.") },
      ],
    },
    {
      rounds: [
        { text: "My sister {have|has} two {child|children}. They {goes|go} to school near {the |}home.", tip: tip("she → has, two children, they → go, at / near home без the.", "she → has, two children, they → go, home алдында the жоқ.") },
        { text: "I {very like|really like} English, but {it difficult|it is difficult} for me.", tip: tip("«Очень нравится» — really like; it is difficult — с is.", "«Өте ұнайды» — really like; it is difficult — is-пен.") },
      ],
    },
  ],
};

const pairs: Game<"pairs"> = {
  template: "pairs",
  topic: "Phrasal verbs for every day",
  level: "B1",
  rule: tip(
    "Фразовый глагол = глагол + частица, и смысл часто меняется полностью: give up — бросить, а не «дать вверх».",
    "Фразалық етістік = етістік + шылау, мағынасы толық өзгереді: give up — тастау, «жоғары беру» емес.",
  ),
  stages: [
    { rounds: [{ pairs: [["get up", "вставать"], ["give up", "бросить (привычку)"], ["look for", "искать"]], tip: tip("Запоминайте фразовый глагол целиком, как одно слово.", "Фразалық етістікті бір сөз ретінде тұтас жаттаңыз.") }] },
    { rounds: [{ pairs: [["turn on", "включить"], ["turn off", "выключить"], ["find out", "узнать"], ["pick up", "поднять / забрать"]], tip: tip("on / off часто значат «вкл / выкл».", "on / off көбіне «қосу / өшіру» дегенді білдіреді.") }] },
    { rounds: [{ pairs: [["look after", "заботиться"], ["look forward to", "ждать с нетерпением"], ["look up", "посмотреть в словаре"], ["put off", "откладывать"], ["run out of", "закончиться (о запасе)"]], tip: tip("Один глагол look — разные частицы, разный смысл.", "Бір look етістігі — әртүрлі шылау, әртүрлі мағына.") }] },
    { rounds: [{ pairs: [["I gave up", "smoking last year."], ["Please turn off", "the light."], ["We ran out of", "milk."], ["She looks after", "her grandmother."], ["Let's put off", "the meeting."]], tip: tip("Соедините начало и конец фразы по смыслу.", "Сөйлемнің басы мен соңын мағынасы бойынша қосыңыз.") }] },
  ],
};

const truefalse: Game<"truefalse"> = {
  template: "truefalse",
  topic: "Present Perfect vs Past Simple",
  level: "B1",
  rule: tip(
    "Есть точное время в прошлом (yesterday, in 2020, ago) — Past Simple. Нет времени, важен результат или опыт — Present Perfect.",
    "Өткендегі нақты уақыт бар (yesterday, in 2020, ago) — Past Simple. Уақыт жоқ, нәтиже не тәжірибе маңызды — Present Perfect.",
  ),
  stages: [
    {
      rounds: [
        { sentence: "I saw this film yesterday.", correct: true, tip: tip("yesterday → Past Simple. Всё верно.", "yesterday → Past Simple. Бәрі дұрыс.") },
        { sentence: "I have seen this film yesterday.", correct: false, fix: "I saw this film yesterday.", tip: tip("С yesterday Present Perfect нельзя.", "yesterday-мен Present Perfect қолданылмайды.") },
        { sentence: "She has lived here since 2019.", correct: true, tip: tip("since + с какого момента → Present Perfect.", "since + қай сәттен → Present Perfect.") },
      ],
    },
    {
      rounds: [
        { sentence: "Have you ever been to London?", correct: true, tip: tip("ever — опыт в жизни → Present Perfect.", "ever — өмірдегі тәжірибе → Present Perfect.") },
        { sentence: "We have moved to Astana two years ago.", correct: false, fix: "We moved to Astana two years ago.", tip: tip("ago — точное время → Past Simple.", "ago — нақты уақыт → Past Simple.") },
        { sentence: "I have lost my keys, so I can't open the door.", correct: true, tip: tip("Результат сейчас (не могу открыть) → Present Perfect.", "Қазіргі нәтиже (аша алмаймын) → Present Perfect.") },
      ],
    },
    {
      rounds: [
        { sentence: "I know him for ten years.", correct: false, fix: "I have known him for ten years.", tip: tip("for + период до сейчас → have known, а не know.", "for + қазірге дейінгі кезең → know емес, have known.") },
        { sentence: "When did you start this job?", correct: true, tip: tip("When…? спрашивает о моменте → Past Simple.", "When…? сәтті сұрайды → Past Simple.") },
        { sentence: "Did you finish your homework already?", correct: false, fix: "Have you finished your homework already?", tip: tip("already обычно с Present Perfect.", "already әдетте Present Perfect-пен.") },
      ],
    },
    {
      rounds: [
        { sentence: "He has worked here in 2015.", correct: false, fix: "He worked here in 2015.", tip: tip("in 2015 — точный год → Past Simple.", "in 2015 — нақты жыл → Past Simple.") },
        { sentence: "I've just finished the report.", correct: true, tip: tip("just — только что → Present Perfect.", "just — жаңа ғана → Present Perfect.") },
        { sentence: "We didn't see Aidos since Monday.", correct: false, fix: "We haven't seen Aidos since Monday.", tip: tip("since Monday → haven't seen.", "since Monday → haven't seen.") },
        { sentence: "Last summer we went to Turkey.", correct: true, tip: tip("Last summer → Past Simple. Верно.", "Last summer → Past Simple. Дұрыс.") },
      ],
    },
  ],
};

const sort: Game<"sort"> = {
  template: "sort",
  topic: "make or do",
  level: "A2",
  rule: tip(
    "do — работа и дела (homework, the dishes, business); make — создаём что-то новое (a cake, a mistake, a decision).",
    "do — жұмыс пен іс (homework, the dishes, business); make — жаңа нәрсе жасаймыз (a cake, a mistake, a decision).",
  ),
  stages: [
    { rounds: [{ buckets: ["make", "do"], items: [{ text: "a cake", bucket: 0 }, { text: "homework", bucket: 1 }, { text: "a phone call", bucket: 0 }, { text: "the dishes", bucket: 1 }], tip: tip("Готовим новое — make; выполняем дело — do.", "Жаңа нәрсе — make; іс орындаймыз — do.") }] },
    { rounds: [{ buckets: ["make", "do"], items: [{ text: "a mistake", bucket: 0 }, { text: "sport", bucket: 1 }, { text: "money", bucket: 0 }, { text: "the shopping", bucket: 1 }, { text: "friends", bucket: 0 }], tip: tip("make a mistake, make money, make friends — это устойчивые сочетания.", "make a mistake, make money, make friends — тұрақты тіркестер.") }] },
    { rounds: [{ buckets: ["make", "do"], items: [{ text: "a decision", bucket: 0 }, { text: "business", bucket: 1 }, { text: "a favour", bucket: 1 }, { text: "an effort", bucket: 0 }, { text: "your best", bucket: 1 }, { text: "a noise", bucket: 0 }], tip: tip("Ловушка: «сделать одолжение» — do a favour, хотя по-русски «сделать».", "Тұзақ: «көмек жасау» — do a favour.") }] },
    { rounds: [{ buckets: ["make", "do"], items: [{ text: "a plan", bucket: 0 }, { text: "the cleaning", bucket: 1 }, { text: "an exam", bucket: 1 }, { text: "progress", bucket: 0 }, { text: "a choice", bucket: 0 }, { text: "nothing", bucket: 1 }, { text: "a promise", bucket: 0 }], tip: tip("do + -ing дела и экзамены; make + решения, планы, обещания.", "do + -ing істер мен емтихан; make + шешім, жоспар, уәде.") }] },
  ],
};

const spell: Game<"spell"> = {
  template: "spell",
  topic: "Everyday words that are hard to spell",
  level: "A2",
  rule: tip(
    "В английском слова пишутся не так, как слышатся. Запоминайте «трудное место» в каждом слове.",
    "Ағылшын сөздері естілгендей жазылмайды. Әр сөздегі «қиын жерді» есте сақтаңыз.",
  ),
  stages: [
    { rounds: [
      { clue: tip("друг", "дос"), word: "friend", tip: tip("В friend есть i перед e: fr-i-e-nd.", "friend сөзінде e алдында i бар: fr-i-e-nd.") },
      { clue: tip("среда (день недели)", "сәрсенбі"), word: "Wednesday", tip: tip("Пишется Wed-nes-day, хотя d не слышно.", "d естілмесе де Wed-nes-day деп жазылады.") },
    ] },
    { rounds: [
      { clue: tip("расписание", "кесте"), word: "schedule", tip: tip("sch в начале: sch-edule.", "Басында sch: sch-edule.") },
      { clue: tip("бизнес, дело", "бизнес, іс"), word: "business", tip: tip("bus-i-ness: после s идёт i.", "bus-i-ness: s-тан кейін i.") },
    ] },
    { rounds: [
      { clue: tip("тихий", "тыныш"), word: "quiet", tip: tip("quiet — тихий, quite — довольно. В quiet e в конце перед t.", "quiet — тыныш, quite — едәуір. quiet-те e соңғы t алдында.") },
      { clue: tip("получать", "алу"), word: "receive", tip: tip("После c пишем ei: rec-ei-ve.", "c-дан кейін ei: rec-ei-ve.") },
    ] },
    { rounds: [
      { clue: tip("необходимый", "қажетті"), word: "necessary", tip: tip("Одна c, две s: ne-c-e-ss-ary.", "Бір c, екі s: ne-c-e-ss-ary.") },
      { clue: tip("правительство", "үкімет"), word: "government", tip: tip("govern + ment — n перед m не теряется.", "govern + ment — m алдындағы n түсіп қалмайды.") },
      { clue: tip("ресторан", "мейрамхана"), word: "restaurant", tip: tip("rest-au-rant: в середине au.", "rest-au-rant: ортасында au.") },
    ] },
  ],
};

const machine: Game<"machine"> = {
  template: "machine",
  topic: "Active → passive",
  level: "B1",
  rule: tip(
    "Пассив: объект становится подлежащим + be в нужном времени + 3-я форма. They built it → It was built.",
    "Ырықсыз етіс: объект бастауыш болады + керек шақтағы be + 3-ші форма. They built it → It was built.",
  ),
  stages: [
    { rounds: [
      { source: "They built this bridge in 1990.", change: "active → passive", tiles: ["This bridge", "was built", "in 1990."], tip: tip("built (прошлое) → was built.", "built (өткен шақ) → was built.") },
      { source: "People speak Kazakh in Kazakhstan.", change: "active → passive", tiles: ["Kazakh", "is spoken", "in Kazakhstan."], tip: tip("speak (настоящее) → is spoken.", "speak (осы шақ) → is spoken.") },
    ] },
    { rounds: [
      { source: "Someone stole my bike.", change: "active → passive", tiles: ["My bike", "was stolen."], tip: tip("stole → was stolen; someone можно не писать.", "stole → was stolen; someone жазбауға болады.") },
      { source: "The company makes phones in Korea.", change: "active → passive", tiles: ["Phones", "are made", "in Korea", "by the company."], tip: tip("Phones — много → are made.", "Phones — көпше → are made.") },
    ] },
    { rounds: [
      { source: "They have opened a new school.", change: "active → passive", tiles: ["A new school", "has been", "opened."], extra: ["have been", "was"], tip: tip("Present Perfect → has / have been + 3-я форма; school одна → has.", "Present Perfect → has / have been + 3-ші форма; school жекеше → has.") },
      { source: "The manager will check the report.", change: "active → passive", tiles: ["The report", "will be", "checked", "by the manager."], extra: ["will"], tip: tip("will → will be + 3-я форма.", "will → will be + 3-ші форма.") },
    ] },
    { rounds: [
      { source: "They are repairing the road.", change: "active → passive", tiles: ["The road", "is being", "repaired."], extra: ["is", "repairing"], tip: tip("Continuous → is being + 3-я форма.", "Continuous → is being + 3-ші форма.") },
      { source: "Aliya wrote this song.", change: "Past Simple → question", tiles: ["Did", "Aliya", "write", "this song?"], extra: ["wrote"], tip: tip("После did глагол в 1-й форме: did … write.", "did-тен кейін етістік 1-ші формада: did … write.") },
      { source: "Nobody told me about the meeting.", change: "active → passive", tiles: ["I", "wasn't told", "about the meeting."], extra: ["didn't told"], tip: tip("Пассив в отрицании: wasn't + 3-я форма.", "Болымсыз пассив: wasn't + 3-ші форма.") },
    ] },
  ],
};

const headline: Game<"headline"> = {
  template: "headline",
  topic: "Passive voice in the news",
  level: "B1",
  rule: tip(
    "В новостях важно, ЧТО случилось, а не кто сделал — поэтому пассив: A school was opened.",
    "Жаңалықта КІМ жасағаны емес, НЕ болғаны маңызды — сондықтан пассив: A school was opened.",
  ),
  stages: [
    { rounds: [
      { headline: "NEW SCHOOL OPENED IN ALMATY", sentence: "A new school ___ in Almaty yesterday.", options: ["was opened", "opened", "is opening"], answer: 0, tip: tip("Школу открыли (она сама не открывалась) → was opened.", "Мектепті ашты (өзі ашылмаған) → was opened.") },
      { headline: "THIEF CAUGHT AT AIRPORT", sentence: "A thief ___ at the airport last night.", options: ["caught", "was caught", "has catch"], answer: 1, tip: tip("Вора поймали → was caught.", "Ұрыны ұстады → was caught.") },
    ] },
    { rounds: [
      { headline: "100 TREES PLANTED IN PARK", sentence: "100 trees ___ in the city park this week.", options: ["have been planted", "has been planted", "have planted"], answer: 0, tip: tip("trees — много → have been planted.", "trees — көпше → have been planted.") },
      { headline: "MATCH CANCELLED", sentence: "Tonight's match ___ because of the snow.", options: ["has cancelled", "has been cancelled", "is cancel"], answer: 1, tip: tip("Матч отменили → has been cancelled.", "Матчты тоқтатты → has been cancelled.") },
    ] },
    { rounds: [
      { headline: "NEW METRO LINE TO BE BUILT", sentence: "A new metro line ___ next year.", options: ["will build", "will be built", "will be build"], answer: 1, tip: tip("will be + 3-я форма: built, не build.", "will be + 3-ші форма: build емес, built.") },
      { headline: "ROAD BEING REPAIRED", sentence: "The main road ___ at the moment.", options: ["is repaired", "is being repaired", "is repairing"], answer: 1, tip: tip("Сейчас, в процессе → is being repaired.", "Қазір, процесте → is being repaired.") },
    ] },
    { rounds: [
      { headline: "PRESIDENT INTERVIEWED BY STUDENTS", sentence: "The president ___ by students on Monday.", options: ["interviewed", "was interviewed", "were interviewed"], answer: 1, tip: tip("president — один → was.", "president — жекеше → was.") },
      { headline: "PRICES RAISED AGAIN", sentence: "Bread prices ___ again this month.", options: ["have been raised", "has been raised", "have raised"], answer: 0, tip: tip("prices — много → have been raised.", "prices — көпше → have been raised.") },
      { headline: "LOST DOG FOUND", sentence: "A lost dog ___ near the river this morning.", options: ["was found", "found", "is find"], answer: 0, tip: tip("Собаку нашли → was found.", "Итті тапты → was found.") },
    ] },
  ],
};

const domino: Game<"domino"> = {
  template: "domino",
  topic: "First and second conditional",
  level: "B1",
  rule: tip(
    "First: If + Present, … will (реально). Second: If + Past, … would (нереально / мечта).",
    "First: If + Present, … will (шынайы). Second: If + Past, … would (шынайы емес / арман).",
  ),
  stages: [
    { rounds: [
      { sentence: "If I miss the bus, I ___ late.", options: ["will be", "would be", "am"], answer: 0, tip: tip("Реальная ситуация → If + Present, will.", "Шынайы жағдай → If + Present, will.") },
      { sentence: "If I am late, my boss ___ angry.", options: ["is", "will be", "would"], answer: 1, tip: tip("Результат в будущем → will be.", "Болашақтағы нәтиже → will be.") },
      { sentence: "If my boss is angry, he ___ me extra work.", options: ["will give", "gives", "gave"], answer: 0, tip: tip("Продолжаем цепочку: will + глагол.", "Тізбекті жалғастырамыз: will + етістік.") },
    ] },
    { rounds: [
      { sentence: "If it ___ tomorrow, we will stay at home.", options: ["will rain", "rains", "rained"], answer: 1, tip: tip("После if — Present, не will.", "if-тен кейін will емес, Present.") },
      { sentence: "If we stay at home, we ___ a film.", options: ["watch", "will watch", "would watch"], answer: 1, tip: tip("Реальный план → will watch.", "Шынайы жоспар → will watch.") },
      { sentence: "If we ___ a film, we will eat popcorn.", options: ["watch", "will watch", "watched"], answer: 0, tip: tip("В части с if — Present: if we watch.", "if бөлігінде — Present: if we watch.") },
    ] },
    { rounds: [
      { sentence: "If I ___ a million, I would buy a house.", options: ["have", "had", "will have"], answer: 1, tip: tip("Мечта → If + Past: had.", "Арман → If + Past: had.") },
      { sentence: "If I bought a house, I ___ a big garden.", options: ["will have", "would have", "had"], answer: 1, tip: tip("Second conditional → would + глагол.", "Second conditional → would + етістік.") },
      { sentence: "If I had a big garden, I ___ apples.", options: ["would grow", "will grow", "grew"], answer: 0, tip: tip("Нереальная ситуация продолжается → would.", "Шынайы емес жағдай жалғасады → would.") },
    ] },
    { rounds: [
      { sentence: "If I ___ you, I would learn English every day.", options: ["was", "were", "am"], answer: 1, tip: tip("If I were you — устойчивый совет, were.", "If I were you — тұрақты кеңес, were.") },
      { sentence: "If I learned English every day, I ___ speak in a year.", options: ["could", "can", "will"], answer: 0, tip: tip("could = would be able — подходит для second conditional.", "could = would be able — second conditional-ға келеді.") },
      { sentence: "If I could speak English, I ___ abroad.", options: ["will work", "would work", "work"], answer: 1, tip: tip("Мечта → would work.", "Арман → would work.") },
      { sentence: "If you heat ice, it ___.", options: ["melts", "would melt", "melted"], answer: 0, tip: tip("Факт / закон природы → zero conditional: Present + Present.", "Факт / табиғат заңы → zero conditional: Present + Present.") },
    ] },
  ],
};

const where: Game<"where"> = {
  template: "where",
  topic: "Prepositions of place",
  level: "A1",
  rule: tip(
    "in — внутри, on — на поверхности, under — под, next to — рядом, behind — за, in front of — перед.",
    "in — ішінде, on — үстінде, under — астында, next to — жанында, behind — артында, in front of — алдында.",
  ),
  stages: [
    { rounds: [
      { thing: "cat", place: "in", mode: "pick", options: ["in", "on", "under"], tip: tip("Кот внутри коробки → in.", "Мысық қораптың ішінде → in.") },
      { thing: "ball", place: "on", mode: "pick", options: ["in", "on", "above"], tip: tip("Касается верха коробки → on.", "Қораптың үстіне тиіп тұр → on.") },
    ] },
    { rounds: [
      { thing: "phone", place: "under", mode: "pick", options: ["on", "under", "behind"], tip: tip("Под коробкой → under.", "Қораптың астында → under.") },
      { thing: "keys", place: "next to", mode: "pick", options: ["next to", "in front of", "between"], tip: tip("Сбоку, рядом → next to.", "Жанында, қасында → next to.") },
    ] },
    { rounds: [
      { thing: "apple", place: "behind", mode: "place", tip: tip("behind — за коробкой, её почти не видно.", "behind — қораптың артында, әрең көрінеді.") },
      { thing: "book", place: "in front of", mode: "place", tip: tip("in front of — перед коробкой, ближе к вам.", "in front of — қораптың алдында, сізге жақын.") },
      { thing: "cat", place: "above", mode: "place", tip: tip("above — выше, но НЕ касается. on — касается.", "above — жоғарыда, бірақ ТИМЕЙДІ. on — тиіп тұр.") },
    ] },
    { rounds: [
      { thing: "ball", place: "between", mode: "pick", options: ["next to", "between", "behind", "in"], tip: tip("Между двумя коробками → between.", "Екі қораптың арасында → between.") },
      { thing: "keys", place: "above", mode: "pick", options: ["on", "above", "in"], tip: tip("Не касается → above, не on.", "Тимейді → on емес, above.") },
      { thing: "phone", place: "in front of", mode: "pick", options: ["behind", "in front of", "next to"], tip: tip("Ближе к вам → in front of.", "Сізге жақынырақ → in front of.") },
      { thing: "apple", place: "under", mode: "pick", options: ["under", "in", "on"], tip: tip("Под коробкой → under.", "Қораптың астында → under.") },
    ] },
  ],
};

const ruler: Game<"ruler"> = {
  template: "ruler",
  topic: "at / on / in for time, since / for",
  level: "A2",
  rule: tip(
    "at — точное время (at 5 p.m.), on — день и дата (on Monday), in — месяц, год, время года (in July).",
    "at — нақты уақыт (at 5 p.m.), on — күн мен күні (on Monday), in — ай, жыл, жыл мезгілі (in July).",
  ),
  stages: [
    { rounds: [
      { phrase: "5 p.m.", sentence: "The lesson starts ___ 5 p.m.", zones: ["at", "on", "in"], answer: 0, tip: tip("Время на часах → at.", "Сағаттағы уақыт → at.") },
      { phrase: "Monday", sentence: "I have a meeting ___ Monday.", zones: ["at", "on", "in"], answer: 1, tip: tip("День недели → on.", "Апта күні → on.") },
      { phrase: "July", sentence: "My birthday is ___ July.", zones: ["at", "on", "in"], answer: 2, tip: tip("Месяц → in.", "Ай → in.") },
    ] },
    { rounds: [
      { phrase: "2019", sentence: "We moved here ___ 2019.", zones: ["at", "on", "in"], answer: 2, tip: tip("Год → in.", "Жыл → in.") },
      { phrase: "the weekend", sentence: "What are you doing ___ the weekend?", zones: ["at", "on", "in"], answer: 0, tip: tip("В британском английском — at the weekend.", "Британ ағылшынында — at the weekend.") },
      { phrase: "15 March", sentence: "The exam is ___ 15 March.", zones: ["at", "on", "in"], answer: 1, tip: tip("Дата → on.", "Күні → on.") },
    ] },
    { rounds: [
      { phrase: "the morning", sentence: "I drink coffee ___ the morning.", zones: ["at", "on", "in"], answer: 2, tip: tip("in the morning, но at night — запомните парой.", "in the morning, бірақ at night — жұбымен жаттаңыз.") },
      { phrase: "night", sentence: "I can't sleep ___ night.", zones: ["at", "on", "in"], answer: 0, tip: tip("at night — исключение.", "at night — ерекше жағдай.") },
      { phrase: "Friday evening", sentence: "Let's meet ___ Friday evening.", zones: ["at", "on", "in"], answer: 1, tip: tip("Есть день недели → on, даже с evening.", "Апта күні бар → on, evening болса да.") },
    ] },
    { rounds: [
      { phrase: "2020", sentence: "I have worked here ___ 2020.", zones: ["since", "for"], answer: 0, tip: tip("since + точка во времени.", "since + уақыттағы нүкте.") },
      { phrase: "three years", sentence: "I have worked here ___ three years.", zones: ["since", "for"], answer: 1, tip: tip("for + период.", "for + кезең.") },
      { phrase: "Monday", sentence: "She has been ill ___ Monday.", zones: ["since", "for"], answer: 0, tip: tip("Monday — точка → since.", "Monday — нүкте → since.") },
      { phrase: "a long time", sentence: "We haven't met ___ a long time.", zones: ["since", "for"], answer: 1, tip: tip("a long time — период → for.", "a long time — кезең → for.") },
    ] },
  ],
};

const ladder: Game<"ladder"> = {
  template: "ladder",
  topic: "Irregular verbs",
  level: "A2",
  rule: tip(
    "Неправильные глаголы не получают -ed: go — went — gone. Их учат тройками.",
    "Бұрыс етістіктер -ed алмайды: go — went — gone. Оларды үштіктермен жаттайды.",
  ),
  stages: [
    { rounds: [
      { meaning: tip("идти", "бару"), forms: ["go", "went", "gone"], ask: 1, options: ["goed", "went", "gone"], tip: tip("go → went (прошедшее).", "go → went (өткен шақ).") },
      { meaning: tip("видеть", "көру"), forms: ["see", "saw", "seen"], ask: 1, options: ["saw", "seed", "seen"], tip: tip("see → saw.", "see → saw.") },
      { meaning: tip("покупать", "сатып алу"), forms: ["buy", "bought", "bought"], ask: 1, options: ["buyed", "bought", "brought"], tip: tip("buy → bought. brought — от bring.", "buy → bought. brought — bring-тен.") },
    ] },
    { rounds: [
      { meaning: tip("писать", "жазу"), forms: ["write", "wrote", "written"], ask: 2, options: ["wrote", "written", "writed"], tip: tip("3-я форма: written (have written).", "3-ші форма: written (have written).") },
      { meaning: tip("есть (кушать)", "жеу"), forms: ["eat", "ate", "eaten"], ask: 2, options: ["ate", "eaten", "eated"], tip: tip("eat → ate → eaten.", "eat → ate → eaten.") },
      { meaning: tip("брать", "алу"), forms: ["take", "took", "taken"], ask: 1, options: ["took", "taked", "taken"], tip: tip("take → took.", "take → took.") },
    ] },
    { rounds: [
      { meaning: tip("думать", "ойлау"), forms: ["think", "thought", "thought"], ask: 1, options: ["thinked", "thought", "taught"], tip: tip("think → thought. taught — от teach.", "think → thought. taught — teach-тен.") },
      { meaning: tip("начинать", "бастау"), forms: ["begin", "began", "begun"], ask: 2, options: ["began", "begun", "beginned"], tip: tip("3-я форма — begun, began — это прошедшее.", "3-ші форма — begun, began — өткен шақ.") },
      { meaning: tip("падать", "құлау"), forms: ["fall", "fell", "fallen"], ask: 1, options: ["fell", "felt", "falled"], tip: tip("fall → fell. felt — от feel.", "fall → fell. felt — feel-ден.") },
    ] },
    { rounds: [
      { meaning: tip("летать", "ұшу"), forms: ["fly", "flew", "flown"], ask: 2, options: ["flew", "flown", "flied"], tip: tip("fly → flew → flown.", "fly → flew → flown.") },
      { meaning: tip("плавать", "жүзу"), forms: ["swim", "swam", "swum"], ask: 2, options: ["swam", "swum", "swimmed"], tip: tip("swim → swam → swum.", "swim → swam → swum.") },
      { meaning: tip("сказать", "айту"), forms: ["say", "said", "said"], ask: 1, options: ["sayed", "said", "told"], tip: tip("say → said. told — от tell.", "say → said. told — tell-ден.") },
      { meaning: tip("выбирать", "таңдау"), forms: ["choose", "chose", "chosen"], ask: 2, options: ["chose", "chosen", "choosed"], tip: tip("choose → chose → chosen.", "choose → chose → chosen.") },
    ] },
  ],
};

const scene: Game<"scene"> = {
  template: "scene",
  topic: "City street words",
  level: "A1",
  rule: tip(
    "Слова улицы: читайте описание — цвет, размер и место подскажут, где предмет.",
    "Көше сөздері: сипаттаманы оқыңыз — түсі, өлшемі мен орны заттың қайда екенін көрсетеді.",
  ),
  stages: [
    { rounds: [
      { scene: "street", mode: "word", find: [
        { thing: "sun", clue: "It is hot and yellow. It is in the sky." },
        { thing: "taxi", clue: "A yellow car. You pay the driver to take you somewhere." },
        { thing: "tree", clue: "It is big and green. Birds live in it." },
      ], tip: tip("Смотрите на цвет из описания: yellow — жёлтый, green — зелёный.", "Сипаттамадағы түске қараңыз: yellow — сары, green — жасыл.") },
      { scene: "street", mode: "word", find: [
        { thing: "dog", clue: "An animal. It is walking with a man." },
        { thing: "bus", clue: "A big green car for many people. Its number is 12." },
        { thing: "cat", clue: "An orange animal. It is sitting on a roof." },
      ], tip: tip("Ищите место: on a roof — на крыше, with a man — с мужчиной.", "Орнын іздеңіз: on a roof — шатырда, with a man — ер адаммен.") },
    ] },
    { rounds: [
      { scene: "street", mode: "word", find: [
        { thing: "bench", clue: "You sit on it in the street or in a park." },
        { thing: "traffic light", clue: "Red means stop, green means go." },
        { thing: "postbox", clue: "A red box. You put your letters in it." },
      ], tip: tip("Описание говорит, для чего предмет: you sit on it — на нём сидят.", "Сипаттама заттың не үшін екенін айтады: you sit on it — оған отырады.") },
      { scene: "street", mode: "word", find: [
        { thing: "streetlight", clue: "A tall lamp. It gives light at night." },
        { thing: "bin", clue: "A green box for rubbish, next to the bench." },
        { thing: "pram", clue: "A baby sleeps in it. A woman is pushing it." },
      ], tip: tip("next to — рядом с: ищите рядом с тем, что уже нашли.", "next to — жанында: тапқан заттың жанынан іздеңіз.") },
    ] },
    { rounds: [
      { scene: "street", mode: "clue", find: [
        { thing: "man", clue: "A grown-up in a blue shirt. He has a dog." },
        { thing: "boy", clue: "A child in a red cap. He is flying a kite." },
        { thing: "woman", clue: "A grown-up in an orange dress." },
        { thing: "girl", clue: "A child in a pink dress, near a ball." },
      ], tip: tip("man / woman — взрослые, boy / girl — дети.", "man / woman — ересектер, boy / girl — балалар.") },
      { scene: "street", mode: "clue", find: [
        { thing: "postbox", clue: "It is red and tall. People post letters here." },
        { thing: "fire hydrant", clue: "It is red and short. Firefighters get water from it." },
        { thing: "traffic cone", clue: "Orange and white. There are two of them on the pavement." },
      ], tip: tip("Оба красные — смотрите на размер: tall — высокий, short — низкий.", "Екеуі де қызыл — өлшеміне қараңыз: tall — биік, short — аласа.") },
    ] },
    { rounds: [
      { scene: "street", mode: "clue", find: [
        { thing: "chimney", clue: "Smoke goes out through it. It is on the roof of the purple house." },
        { thing: "awning", clue: "Red and white stripes over the bakery window." },
        { thing: "zebra crossing", clue: "White stripes on the road. You walk across here." },
        { thing: "flowerpot", clue: "A box of flowers under a window of the pink building." },
      ], tip: tip("Описание показывает место: on the roof, over the window, on the road.", "Сипаттама орнын көрсетеді: on the roof, over the window, on the road.") },
      { scene: "street", mode: "clue", find: [
        { thing: "kite", clue: "It is green and flies high. A boy holds its string." },
        { thing: "skateboard", clue: "A board with four small wheels, on the grass." },
        { thing: "puddle", clue: "Water on the ground after rain, next to the cones." },
        { thing: "clock", clue: "It is round and shows the time. It is on the pink building." },
      ], tip: tip("Читайте каждое слово описания — оно ведёт к предмету.", "Сипаттаманың әр сөзін оқыңыз — ол затқа апарады.") },
    ] },
  ],
};

export const SAMPLES: Record<TemplateId, AnyGame> = {
  builder,
  timeline,
  detective,
  pairs,
  truefalse,
  sort,
  spell,
  machine,
  headline,
  domino,
  where,
  ruler,
  ladder,
  scene,
};

/* ───── «Find it in the picture»: one built-in game per picture ───── */

type F = [thing: string, clue: string];
const sr = (scene: SceneId, mode: SceneRound["mode"], find: F[], t: L10n): SceneRound => ({ scene, mode, find: find.map(([thing, clue]) => ({ thing, clue })), tip: t });
const sceneGame = (scene: SceneId, topic: string, rule: L10n, stages: SceneRound[][]): Game<"scene"> => ({ template: "scene", topic, level: "A1", rule, stages: stages.map((rounds) => ({ rounds })) });

const kitchen = sceneGame("kitchen", "Kitchen words", tip("Слова кухни: описание говорит, для чего предмет и где он.", "Ас үй сөздері: сипаттама заттың не үшін және қайда екенін айтады."), [
  [
    sr("kitchen", "word", [["fridge", "It is tall and white. It keeps food cold."], ["kettle", "You boil water in it for tea."], ["cat", "A grey animal sitting on the floor."]], tip("keeps food cold — хранит еду холодной.", "keeps food cold — тағамды суық сақтайды.")),
    sr("kitchen", "word", [["table", "You eat at it. It is in the middle."], ["clock", "It is round and shows the time."], ["apple", "A red fruit on the plate."]], tip("in the middle — посередине.", "in the middle — ортасында.")),
  ],
  [
    sr("kitchen", "word", [["cooker", "You cook food on it. It has an oven."], ["sink", "You wash the dishes in it."], ["microwave", "It heats food fast. It is on the far left."]], tip("wash the dishes — мыть посуду.", "wash the dishes — ыдыс жуу.")),
    sr("kitchen", "word", [["teapot", "You make tea in it. It is on the table."], ["bowl", "A blue dish for soup."], ["towel", "You dry your hands with it."]], tip("dry your hands — вытирать руки.", "dry your hands — қолды сүрту.")),
  ],
  [
    sr("kitchen", "clue", [["kettle", "You boil water in it. It is red."], ["teapot", "You make tea in it. It is blue."], ["cup", "You drink from it. It is pink."]], tip("kettle — кипятит воду, teapot — для заварки.", "kettle — су қайнатады, teapot — шай демдеуге.")),
    sr("kitchen", "clue", [["frying pan", "Black and flat. You fry eggs in it."], ["saucepan", "Blue, with a lid. You cook soup in it."], ["plate", "You put food on it before you eat."]], tip("frying pan — плоская, saucepan — глубокая, с крышкой.", "frying pan — жалпақ, saucepan — терең, қақпағы бар.")),
  ],
  [
    sr("kitchen", "clue", [["cupboard", "You keep dishes in it. There are three high on the wall."], ["shelf", "A long piece of wood on the wall with jars on it."], ["jar", "Glass, with a red lid. You keep food in it."], ["lamp", "It hangs from the ceiling and gives light."]], tip("hangs from the ceiling — висит с потолка.", "hangs from the ceiling — төбеден ілулі тұр.")),
    sr("kitchen", "clue", [["broom", "You clean the floor with it."], ["cutting board", "You cut vegetables on it."], ["carrot", "An orange vegetable."], ["tap", "Water comes out of it."]], tip("Читайте глагол: clean, cut, comes out — он подсказывает предмет.", "Етістікті оқыңыз: clean, cut, comes out — ол затты көрсетеді.")),
  ],
]);

const office = sceneGame("office", "Office words", tip("Слова офиса: ищите по описанию — что делает предмет и где он.", "Кеңсе сөздері: сипаттама бойынша іздеңіз — зат не істейді және қайда."), [
  [
    sr("office", "word", [["computer", "It has a big screen. You work on it."], ["chair", "You sit on it. It has wheels."], ["clock", "It is round and shows the time."]], tip("has wheels — на колёсиках.", "has wheels — дөңгелегі бар.")),
    sr("office", "word", [["door", "You open it to come in."], ["plant", "It is green and grows in a pot."], ["window", "You can see outside through it."]], tip("grows in a pot — растёт в горшке.", "grows in a pot — құмырада өседі.")),
  ],
  [
    sr("office", "word", [["printer", "It prints your documents."], ["keyboard", "You type on it."], ["mouse", "You click with it."]], tip("type — печатать на клавиатуре, click — нажимать.", "type — пернетақтада теру, click — басу.")),
    sr("office", "word", [["calendar", "It shows the days and months."], ["bookshelf", "It is full of books."], ["umbrella", "You use it when it rains."]], tip("when it rains — когда идёт дождь.", "when it rains — жаңбыр жауғанда.")),
  ],
  [
    sr("office", "clue", [["laptop", "A small computer you can open, close and carry."], ["computer", "A big screen on a stand, behind the keyboard."], ["mug", "A yellow cup for coffee."]], tip("laptop можно носить с собой, computer стоит на столе.", "laptop-ты алып жүруге болады, computer үстелде тұрады.")),
    sr("office", "clue", [["whiteboard", "You write on it with a marker. It has a chart."], ["picture", "It shows mountains. It hangs on the wall."], ["calendar", "It shows the days of the month."]], tip("Все три на стене — читайте, что на них.", "Үшеуі де қабырғада — оларда не барын оқыңыз.")),
  ],
  [
    sr("office", "clue", [["water cooler", "You get cold water from it. It has a blue bottle."], ["filing cabinet", "It has drawers for papers. The printer is on it."], ["bin", "You throw rubbish in it."], ["bag", "You carry your things in it. It is brown."]], tip("drawers — ящики, rubbish — мусор.", "drawers — тартпалар, rubbish — қоқыс.")),
    sr("office", "clue", [["man", "He is wearing a green shirt."], ["woman", "She is wearing a purple dress."], ["box", "It is made of cardboard. It is on the floor."], ["lamp", "It gives light on the desk. It is green."]], tip("he — он (мужчина), she — она (женщина).", "he — ол (ер адам), she — ол (әйел).")),
  ],
]);

const airport = sceneGame("airport", "Airport words", tip("Слова аэропорта: описание говорит, кто это или для чего предмет.", "Әуежай сөздері: сипаттама кім екенін немесе не үшін екенін айтады."), [
  [
    sr("airport", "word", [["plane", "It flies in the sky. It is outside the window."], ["suitcase", "You put your clothes in it when you travel."], ["clock", "It shows the time."]], tip("outside the window — за окном.", "outside the window — терезенің сыртында.")),
    sr("airport", "word", [["pilot", "He flies the plane."], ["passport", "You show it at the border."], ["seats", "You sit and wait here."]], tip("border — граница.", "border — шекара.")),
  ],
  [
    sr("airport", "word", [["departures board", "It shows the times and gates of flights."], ["check-in desk", "You give your bag and get your ticket here."], ["ticket", "It shows your seat and flight."]], tip("departures — вылеты, gate — выход на посадку.", "departures — ұшулар, gate — отырғызу шығысы.")),
    sr("airport", "word", [["trolley", "You push your bags on it."], ["backpack", "A bag you carry on your back."], ["exit sign", "It shows the way out."]], tip("the way out — выход.", "the way out — шығатын жол.")),
  ],
  [
    sr("airport", "clue", [["pilot", "He flies the plane. He wears a dark blue cap."], ["flight attendant", "She helps passengers on the plane. She wears red."], ["man", "He is a passenger in a grey jacket."]], tip("Смотрите на одежду: dark blue — тёмно-синий, red — красный, grey — серый.", "Киіміне қараңыз: dark blue — қою көк, red — қызыл, grey — сұр.")),
    sr("airport", "clue", [["passport", "A small dark red book with your photo."], ["ticket", "A piece of paper with your seat number."], ["toilet sign", "A blue sign with a man and a woman on it."]], tip("Паспорт — книжка, билет — листок бумаги.", "Төлқұжат — кітапша, билет — қағаз парақ.")),
  ],
  [
    sr("airport", "clue", [["control tower", "A tall building. People there tell planes when to land."], ["camera", "It watches people. It is high on the wall."], ["wet floor sign", "Yellow. It says: be careful, the floor is wet!"], ["cloud", "It is white and it is in the sky."]], tip("land — приземляться, be careful — осторожно.", "land — қону, be careful — абайлаңыз.")),
    sr("airport", "clue", [["boy", "A child in a yellow T-shirt."], ["bin", "You throw rubbish in it."], ["plant", "It is green, in a pot in the corner."], ["backpack", "It is orange and it is on a seat."]], tip("in the corner — в углу, on a seat — на сиденье.", "in the corner — бұрышта, on a seat — орындықта.")),
  ],
]);

/** The built-in «find it» game for every picture (the street one is also SAMPLES.scene). */
export const SCENE_SAMPLES: Record<SceneId, Game<"scene">> = { street: scene, kitchen, office, airport };
