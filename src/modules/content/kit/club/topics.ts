/**
 * Speaking club with the AI teacher Асель: topics to discuss or debate.
 * Demo content — the real version gets topics from the methodologist's admin panel
 * and Асель's replies from the AI model (see 10 Бэкенд in the vault).
 * Kazakh lines need a native speaker's check.
 */

/** A line in English with its translation (shown on tap). */
export type Line = { en: string; ru: string; kk: string };

export type ClubQuestion = Line & { starter: string };

export type ClubSide = { label: Line; args: Line[] };

export type ClubTopic = {
  id: string;
  emoji: string;
  level: "A1" | "A2" | "B1" | "B2";
  title: Line;
  questions: ClubQuestion[];
  /** Asel's own opinion — used when the student asks «And you?». */
  opinion: Line;
  /** Two positions for a debate; no sides → discussion only. */
  sides?: [ClubSide, ClubSide];
  words: { en: string; ru: string; kk: string }[];
};

export const CLUB_PHRASES = {
  discuss: ["I think … because …", "In my opinion, …", "For example, …", "What about you?"],
  debate: ["I disagree, because …", "That's true, but …", "On the other hand, …", "Let me give an example: …"],
};

export const clubTopics: ClubTopic[] = [
  {
    id: "weekend",
    emoji: "🌤️",
    level: "A1",
    title: { en: "My weekend", ru: "Мои выходные", kk: "Менің демалысым" },
    questions: [
      { en: "What do you usually do on weekends?", ru: "Что вы обычно делаете на выходных?", kk: "Демалыс күндері әдетте не істейсіз?", starter: "On weekends I usually …" },
      { en: "What did you do last Saturday?", ru: "Что вы делали в прошлую субботу?", kk: "Өткен сенбіде не істедіңіз?", starter: "Last Saturday I …" },
      { en: "Do you like to rest at home or go out?", ru: "Вы любите отдыхать дома или выходить куда-то?", kk: "Үйде демалғанды ұнатасыз ба, әлде сыртқа шыққанды ма?", starter: "I like to … because …" },
      { en: "What is a perfect weekend for you?", ru: "Какие выходные для вас идеальные?", kk: "Сіз үшін тамаша демалыс қандай?", starter: "A perfect weekend for me is …" },
    ],
    opinion: { en: "I love a slow Sunday: tea, a walk in the park and a good book.", ru: "Я люблю спокойное воскресенье: чай, прогулка в парке и хорошая книга.", kk: "Мен баяу жексенбіні жақсы көремін: шай, саябақта серуен және жақсы кітап." },
    words: [
      { en: "usually", ru: "обычно", kk: "әдетте" },
      { en: "rest", ru: "отдыхать", kk: "демалу" },
      { en: "go out", ru: "выходить куда-то", kk: "сыртқа шығу" },
      { en: "perfect", ru: "идеальный", kk: "тамаша" },
    ],
  },
  {
    id: "food",
    emoji: "🍲",
    level: "A1",
    title: { en: "Food I love", ru: "Любимая еда", kk: "Сүйікті тағам" },
    questions: [
      { en: "What is your favourite dish?", ru: "Какое ваше любимое блюдо?", kk: "Сүйікті тағамыңыз қандай?", starter: "My favourite dish is …" },
      { en: "Can you cook it? How?", ru: "Вы умеете его готовить? Как?", kk: "Оны пісіре аласыз ба? Қалай?", starter: "Yes, I can. First, …" },
      { en: "How do you describe beshbarmak to a foreigner?", ru: "Как вы опишете бешбармак иностранцу?", kk: "Бешбармақты шетелдікке қалай сипаттайсыз?", starter: "Beshbarmak is a dish with …" },
      { en: "Do you prefer home food or restaurants?", ru: "Вы предпочитаете домашнюю еду или рестораны?", kk: "Үй тағамын ұнатасыз ба, әлде мейрамхананы ма?", starter: "I prefer … because …" },
    ],
    opinion: { en: "My favourite is beshbarmak at my grandmother's house — nothing is better!", ru: "Моё любимое — бешбармак у бабушки, ничего лучше нет!", kk: "Менің сүйіктім — әжемнің үйіндегі бешбармақ, одан артық ештеңе жоқ!" },
    words: [
      { en: "dish", ru: "блюдо", kk: "тағам" },
      { en: "cook", ru: "готовить", kk: "пісіру" },
      { en: "meat", ru: "мясо", kk: "ет" },
      { en: "prefer", ru: "предпочитать", kk: "артық көру" },
    ],
  },
  {
    id: "my-mistakes",
    emoji: "🎯",
    level: "A1",
    title: { en: "Practise my mistakes: am / is / are", ru: "Мои ошибки: am / is / are", kk: "Менің қателерім: am / is / are" },
    questions: [
      { en: "How are you today? Are you busy?", ru: "Как вы сегодня? Вы заняты?", kk: "Бүгін қалайсыз? Бос емессіз бе?", starter: "I am … today." },
      { en: "Where are you from? Where is your family now?", ru: "Откуда вы? Где сейчас ваша семья?", kk: "Қайдан боласыз? Отбасыңыз қазір қайда?", starter: "I am from … My family is in …" },
      { en: "What is your job? Is it interesting?", ru: "Кем вы работаете? Это интересно?", kk: "Жұмысыңыз қандай? Қызық па?", starter: "I am a … It is …" },
      { en: "Who are your best friends? What are they like?", ru: "Кто ваши лучшие друзья? Какие они?", kk: "Ең жақын достарыңыз кім? Олар қандай?", starter: "My best friends are … They are …" },
    ],
    opinion: { en: "I am fine, thank you! I am a teacher, and my job is very interesting.", ru: "У меня всё хорошо, спасибо! Я учитель, и моя работа очень интересная.", kk: "Жақсымын, рахмет! Мен мұғаліммін, жұмысым өте қызық." },
    words: [
      { en: "busy", ru: "занятой", kk: "бос емес" },
      { en: "tired", ru: "уставший", kk: "шаршаған" },
      { en: "interesting", ru: "интересный", kk: "қызық" },
      { en: "friendly", ru: "дружелюбный", kk: "мейірімді" },
    ],
  },
  {
    id: "almaty-astana",
    emoji: "🏙️",
    level: "A2",
    title: { en: "Almaty or Astana?", ru: "Алматы или Астана?", kk: "Алматы ма, Астана ма?" },
    questions: [
      { en: "Which city do you like more, Almaty or Astana?", ru: "Какой город вам больше нравится: Алматы или Астана?", kk: "Қай қала көбірек ұнайды: Алматы ма, Астана ма?", starter: "I like … more because …" },
      { en: "What is the best place to visit there?", ru: "Какое место там лучше всего посетить?", kk: "Ол жерде қай жерге барған жөн?", starter: "The best place is … because …" },
      { en: "Where is it better to live with a family?", ru: "Где лучше жить с семьёй?", kk: "Отбасымен қай жерде тұрған жақсы?", starter: "For a family, … is better because …" },
    ],
    opinion: { en: "I love the mountains, so my heart is in Almaty. But Astana is so modern!", ru: "Я люблю горы, поэтому моё сердце в Алматы. Но Астана такая современная!", kk: "Мен тауды жақсы көремін, сондықтан жүрегім Алматыда. Бірақ Астана сондай заманауи!" },
    sides: [
      {
        label: { en: "Almaty is better", ru: "Алматы лучше", kk: "Алматы жақсырақ" },
        args: [
          { en: "Almaty has mountains — you can go skiing after work.", ru: "В Алматы горы — после работы можно поехать кататься на лыжах.", kk: "Алматыда тау бар — жұмыстан кейін шаңғы тебуге болады." },
          { en: "The weather in Almaty is warmer and softer.", ru: "Погода в Алматы теплее и мягче.", kk: "Алматының ауа райы жылырақ әрі жұмсақ." },
          { en: "Almaty has more cafés, parks and old streets.", ru: "В Алматы больше кафе, парков и старых улиц.", kk: "Алматыда кафе, саябақ және көне көшелер көбірек." },
        ],
      },
      {
        label: { en: "Astana is better", ru: "Астана лучше", kk: "Астана жақсырақ" },
        args: [
          { en: "Astana is the capital — there are more new jobs.", ru: "Астана — столица, там больше новых рабочих мест.", kk: "Астана — астана, онда жаңа жұмыс орындары көбірек." },
          { en: "The air in Astana is cleaner — there is less smog.", ru: "Воздух в Астане чище — меньше смога.", kk: "Астананың ауасы тазарақ — түтін аз." },
          { en: "Astana is new and modern, with wide roads and new flats.", ru: "Астана новая и современная: широкие дороги, новые квартиры.", kk: "Астана жаңа әрі заманауи: кең жолдар, жаңа пәтерлер." },
        ],
      },
    ],
    words: [
      { en: "capital", ru: "столица", kk: "астана" },
      { en: "modern", ru: "современный", kk: "заманауи" },
      { en: "mountains", ru: "горы", kk: "таулар" },
      { en: "air", ru: "воздух", kk: "ауа" },
    ],
  },
  {
    id: "remote-office",
    emoji: "💻",
    level: "B1",
    title: { en: "Remote work or office?", ru: "Удалёнка или офис?", kk: "Қашықтан жұмыс па, кеңсе ме?" },
    questions: [
      { en: "Do you work from home or in an office?", ru: "Вы работаете из дома или в офисе?", kk: "Үйден жұмыс істейсіз бе, әлде кеңседе ме?", starter: "I work … and I like it because …" },
      { en: "What is the hardest thing about working from home?", ru: "Что самое трудное в работе из дома?", kk: "Үйден жұмыс істеудің ең қиыны не?", starter: "The hardest thing is …" },
      { en: "Will offices disappear in ten years?", ru: "Исчезнут ли офисы через десять лет?", kk: "Он жылдан кейін кеңселер жойыла ма?", starter: "I don't think so, because …" },
    ],
    opinion: { en: "I think a mix is best: two days at home, three days with the team.", ru: "Я думаю, лучше всего смешанный формат: два дня дома, три дня с командой.", kk: "Менің ойымша, аралас формат ең жақсы: екі күн үйде, үш күн командамен." },
    sides: [
      {
        label: { en: "Remote work is better", ru: "Удалёнка лучше", kk: "Қашықтан жұмыс жақсырақ" },
        args: [
          { en: "You don't lose two hours a day in traffic.", ru: "Вы не теряете два часа в день в пробках.", kk: "Кептелісте күніне екі сағат жоғалтпайсыз." },
          { en: "You can live anywhere — even in your home village.", ru: "Можно жить где угодно — даже в родном ауле.", kk: "Кез келген жерде тұруға болады — тіпті туған ауылыңда да." },
          { en: "Many people work faster when nobody interrupts them.", ru: "Многие работают быстрее, когда их никто не отвлекает.", kk: "Көп адам ешкім алаңдатпағанда тезірек жұмыс істейді." },
        ],
      },
      {
        label: { en: "The office is better", ru: "Офис лучше", kk: "Кеңсе жақсырақ" },
        args: [
          { en: "In the office, new people learn faster from colleagues.", ru: "В офисе новички быстрее учатся у коллег.", kk: "Кеңседе жаңа қызметкерлер әріптестерінен тезірек үйренеді." },
          { en: "Home and work are separate, so you can really rest in the evening.", ru: "Дом и работа разделены, и вечером можно по-настоящему отдохнуть.", kk: "Үй мен жұмыс бөлек, кешке шын демалуға болады." },
          { en: "A team builds trust when people meet face to face.", ru: "Команда строит доверие, когда люди встречаются лично.", kk: "Адамдар бетпе-бет кездескенде команда сенім қалыптастырады." },
        ],
      },
    ],
    words: [
      { en: "commute", ru: "дорога на работу", kk: "жұмысқа бару жолы" },
      { en: "colleague", ru: "коллега", kk: "әріптес" },
      { en: "productive", ru: "продуктивный", kk: "өнімді" },
      { en: "flexible", ru: "гибкий", kk: "икемді" },
    ],
  },
  {
    id: "social-media",
    emoji: "📱",
    level: "B1",
    title: { en: "Social media: good or bad?", ru: "Соцсети: хорошо или плохо?", kk: "Әлеуметтік желілер: жақсы ма, жаман ба?" },
    questions: [
      { en: "How much time do you spend on social media every day?", ru: "Сколько времени в день вы проводите в соцсетях?", kk: "Күніне әлеуметтік желілерде қанша уақыт өткізесіз?", starter: "I spend about … a day." },
      { en: "What do you use: Instagram, TikTok, Threads?", ru: "Чем вы пользуетесь: Instagram, TikTok, Threads?", kk: "Қайсысын қолданасыз: Instagram, TikTok, Threads?", starter: "I mostly use … because …" },
      { en: "Should children have phones at school?", ru: "Нужны ли детям телефоны в школе?", kk: "Балаларға мектепте телефон керек пе?", starter: "I think children should … because …" },
    ],
    opinion: { en: "I use social media to learn new things, but I turn notifications off in the evening.", ru: "Я пользуюсь соцсетями, чтобы узнавать новое, но вечером выключаю уведомления.", kk: "Мен әлеуметтік желіні жаңа нәрсе үйрену үшін қолданамын, бірақ кешке хабарландыруларды өшіремін." },
    sides: [
      {
        label: { en: "Social media is good", ru: "Соцсети — это хорошо", kk: "Әлеуметтік желі — жақсы" },
        args: [
          { en: "Small businesses in Kazakhstan find clients on Instagram for free.", ru: "Малый бизнес в Казахстане бесплатно находит клиентов в Instagram.", kk: "Қазақстандағы шағын бизнес Instagram арқылы тегін клиент табады." },
          { en: "You can learn anything — even English — from short videos.", ru: "Из коротких видео можно выучить что угодно — даже английский.", kk: "Қысқа видеолардан кез келген нәрсені үйренуге болады — тіпті ағылшынды." },
          { en: "Families who live far apart can see each other every day.", ru: "Семьи, которые живут далеко, могут видеть друг друга каждый день.", kk: "Алыста тұратын отбасылар бір-бірін күнде көре алады." },
        ],
      },
      {
        label: { en: "Social media is bad", ru: "Соцсети — это плохо", kk: "Әлеуметтік желі — жаман" },
        args: [
          { en: "People sleep less because they scroll late at night.", ru: "Люди меньше спят, потому что листают ленту допоздна.", kk: "Адамдар түнге дейін парақтап, аз ұйықтайды." },
          { en: "Many posts are fake, and people believe them.", ru: "Многие посты — фейк, и люди им верят.", kk: "Көп жазба жалған, бірақ адамдар оған сенеді." },
          { en: "Teenagers compare their lives with perfect pictures and feel bad.", ru: "Подростки сравнивают свою жизнь с идеальными картинками и расстраиваются.", kk: "Жасөспірімдер өмірін мінсіз суреттермен салыстырып, көңілі түседі." },
        ],
      },
    ],
    words: [
      { en: "scroll", ru: "листать ленту", kk: "парақтау" },
      { en: "fake", ru: "фейк, подделка", kk: "жалған" },
      { en: "addicted", ru: "зависимый", kk: "тәуелді" },
      { en: "notifications", ru: "уведомления", kk: "хабарландырулар" },
    ],
  },
  {
    id: "three-languages",
    emoji: "🗣️",
    level: "B1",
    title: { en: "Should children learn three languages?", ru: "Нужно ли детям учить три языка?", kk: "Балалар үш тіл үйренуі керек пе?" },
    questions: [
      { en: "Which languages did you learn at school?", ru: "Какие языки вы учили в школе?", kk: "Мектепте қандай тілдерді оқыдыңыз?", starter: "At school I learned …" },
      { en: "What age is best to start a new language?", ru: "В каком возрасте лучше начинать новый язык?", kk: "Жаңа тілді қай жаста бастаған дұрыс?", starter: "I think the best age is … because …" },
      { en: "Why do you need English in your life?", ru: "Зачем вам английский в жизни?", kk: "Өміріңізде ағылшын тілі не үшін керек?", starter: "I need English to …" },
    ],
    opinion: { en: "I believe Kazakh, Russian and English together open every door for a child.", ru: "Я считаю, что казахский, русский и английский вместе открывают ребёнку все двери.", kk: "Менің ойымша, қазақ, орыс және ағылшын тілдері бірге балаға барлық есікті ашады." },
    sides: [
      {
        label: { en: "Yes, three languages", ru: "Да, три языка", kk: "Иә, үш тіл" },
        args: [
          { en: "Children learn languages faster than adults.", ru: "Дети учат языки быстрее взрослых.", kk: "Балалар тілді ересектерден тезірек үйренеді." },
          { en: "English gives access to the best universities and jobs.", ru: "Английский открывает доступ к лучшим университетам и работе.", kk: "Ағылшын тілі ең үздік университеттер мен жұмысқа жол ашады." },
          { en: "In Kazakhstan, people use Kazakh and Russian every day anyway.", ru: "В Казахстане люди и так каждый день используют казахский и русский.", kk: "Қазақстанда адамдар қазақ және орыс тілін бәрібір күнде қолданады." },
        ],
      },
      {
        label: { en: "No, too much", ru: "Нет, это слишком", kk: "Жоқ, бұл тым көп" },
        args: [
          { en: "Children get tired — they also need time to play.", ru: "Дети устают — им нужно время и на игры.", kk: "Балалар шаршайды — оларға ойнауға да уақыт керек." },
          { en: "It is better to know one language well than three badly.", ru: "Лучше знать один язык хорошо, чем три плохо.", kk: "Үш тілді нашар білгенше, бір тілді жақсы білген дұрыс." },
          { en: "Many schools don't have good English teachers yet.", ru: "Во многих школах пока нет хороших учителей английского.", kk: "Көп мектепте әлі жақсы ағылшын мұғалімдері жоқ." },
        ],
      },
    ],
    words: [
      { en: "fluent", ru: "свободно владеющий", kk: "еркін меңгерген" },
      { en: "native language", ru: "родной язык", kk: "ана тілі" },
      { en: "access", ru: "доступ", kk: "қолжетімділік" },
      { en: "confused", ru: "запутавшийся", kk: "шатасқан" },
    ],
  },
  {
    id: "ai-work",
    emoji: "🤖",
    level: "B2",
    title: { en: "Will AI take our jobs?", ru: "Заберёт ли ИИ нашу работу?", kk: "ЖИ жұмысымызды тартып ала ма?" },
    questions: [
      { en: "Do you use AI tools at work? For what?", ru: "Вы пользуетесь ИИ на работе? Для чего?", kk: "Жұмыста ЖИ құралдарын қолданасыз ба? Не үшін?", starter: "Yes, I use it to …" },
      { en: "Which jobs will change the most?", ru: "Какие профессии изменятся сильнее всего?", kk: "Қай мамандықтар ең көп өзгереді?", starter: "I think … will change the most, because …" },
      { en: "What skills will people need in ten years?", ru: "Какие навыки понадобятся людям через десять лет?", kk: "Он жылдан кейін адамдарға қандай дағдылар керек болады?", starter: "People will need …" },
    ],
    opinion: { en: "I'm an AI myself, so I'm biased! I think AI will help people, but people will still make the decisions.", ru: "Я сама ИИ, так что я необъективна! Думаю, ИИ будет помогать людям, но решения всё равно будут принимать люди.", kk: "Мен өзім ЖИ-мін, сондықтан бейтарап емеспін! Менің ойымша, ЖИ адамдарға көмектеседі, бірақ шешімді бәрібір адамдар қабылдайды." },
    sides: [
      {
        label: { en: "Yes, AI will take many jobs", ru: "Да, ИИ заберёт много работы", kk: "Иә, ЖИ көп жұмысты алады" },
        args: [
          { en: "AI already writes texts and answers clients 24 hours a day.", ru: "ИИ уже пишет тексты и отвечает клиентам 24 часа в сутки.", kk: "ЖИ қазірдің өзінде мәтін жазып, клиенттерге тәулік бойы жауап береді." },
          { en: "Companies always choose the cheaper option.", ru: "Компании всегда выбирают более дешёвый вариант.", kk: "Компаниялар әрқашан арзанырақ нұсқаны таңдайды." },
          { en: "Robots and AI don't get tired or sick.", ru: "Роботы и ИИ не устают и не болеют.", kk: "Роботтар мен ЖИ шаршамайды да, ауырмайды да." },
        ],
      },
      {
        label: { en: "No, AI will create new jobs", ru: "Нет, ИИ создаст новые профессии", kk: "Жоқ, ЖИ жаңа мамандықтар ашады" },
        args: [
          { en: "Computers didn't kill jobs — they created millions of new ones.", ru: "Компьютеры не уничтожили работу — они создали миллионы новых мест.", kk: "Компьютерлер жұмысты жоймады — миллиондаған жаңа орын ашты." },
          { en: "People trust people: doctors, teachers, managers.", ru: "Люди доверяют людям: врачам, учителям, руководителям.", kk: "Адамдар адамға сенеді: дәрігерге, мұғалімге, басшыға." },
          { en: "AI makes mistakes, so someone must check its work.", ru: "ИИ ошибается, поэтому кто-то должен проверять его работу.", kk: "ЖИ қателеседі, сондықтан оның жұмысын біреу тексеруі керек." },
        ],
      },
    ],
    words: [
      { en: "replace", ru: "заменить", kk: "алмастыру" },
      { en: "skills", ru: "навыки", kk: "дағдылар" },
      { en: "automate", ru: "автоматизировать", kk: "автоматтандыру" },
      { en: "trust", ru: "доверять", kk: "сену" },
    ],
  },
];

/** «Free topic»: the student brings their own subject. */
export const freeTopic: ClubTopic = {
  id: "free",
  emoji: "💬",
  level: "A1",
  title: { en: "Free topic", ru: "Свободная тема", kk: "Еркін тақырып" },
  questions: [
    { en: "What would you like to talk about today?", ru: "О чём вы хотите поговорить сегодня?", kk: "Бүгін не туралы сөйлескіңіз келеді?", starter: "I want to talk about …" },
    { en: "Why is this topic important to you?", ru: "Почему эта тема важна для вас?", kk: "Бұл тақырып сіз үшін неге маңызды?", starter: "It is important to me because …" },
    { en: "What do people in Kazakhstan think about it?", ru: "Что думают об этом в Казахстане?", kk: "Қазақстанда бұл туралы не ойлайды?", starter: "Many people here think …" },
    { en: "Has your opinion changed over the years?", ru: "Ваше мнение менялось с годами?", kk: "Жылдар бойы пікіріңіз өзгерді ме?", starter: "Yes, before I thought … but now …" },
  ],
  opinion: { en: "I'm curious about everything — that's why I like free topics!", ru: "Мне интересно всё — поэтому я люблю свободные темы!", kk: "Маған бәрі қызық — сондықтан еркін тақырыпты ұнатамын!" },
  words: [],
};

export const allClubTopics = [...clubTopics, freeTopic];
export const getClubTopic = (id: string) => allClubTopics.find((t) => t.id === id);
