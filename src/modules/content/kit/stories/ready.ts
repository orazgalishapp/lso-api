import type { L10n } from "../games/types.js";
import { pickFormat } from "./formats.js";
import { STORY_SAMPLES } from "./samples.js";
import type { Answers, Story } from "./types.js";

/**
 * Ready stories by grammar. Without the AI the student still gets a story on the rule they asked for: the topic is
 * recognised first (grammarOf), the format only chooses between stories on that rule. When there is no story on the
 * topic, readyStory() returns null and the site says so; a story on another rule is never shown instead.
 * The same file lives in lso-web/src/lib/stories and lso-api/src/modules/content/kit/stories.
 * ⚠️ Kazakh text is a draft: needs a native speaker's review.
 */

const t = (ru: string, kk: string): L10n => ({ ru, kk });

const first: Story = {
  format: "branching",
  topic: "First Conditional",
  level: "A2",
  title: "The Last Bus from Medeu",
  rule: t(
    "First Conditional: If + Present Simple, … will + глагол — реальное условие в будущем. После if слово will не ставим.",
    "First Conditional: If + Present Simple, … will + етістік — болашақтағы шынайы шарт. if сөзінен кейін will қойылмайды.",
  ),
  chapter: 1,
  passport: {
    characters: ["Dina, a student", "Arman, her older brother"],
    setting: "The mountains near Almaty on a cold winter evening",
    summary: "Dina and Arman were skating at Medeu when it started to snow. They talked about what will happen if they miss the last bus. They ran, caught the bus and promised to go home earlier next time.",
  },
  blocks: [
    { type: "p", text: "It was a cold evening at Medeu. Dina and her brother Arman were skating. Then big white snowflakes began to fall. “Look at the sky,” said Arman. “If it [[snows]] all night, they [[will close]] the road.”" },
    {
      type: "choice",
      prompt: "Dina looked at her phone. It was 8:40. “The last bus leaves at nine. If we ___ now, we will catch it.”",
      options: [
        { text: "leave", correct: true, outcome: "“If we [[leave]] now, we [[will catch]] it.” Arman nodded, and they took off their skates.", why: t("После if — Present Simple: leave. Слово will стоит в другой части.", "if сөзінен кейін — Present Simple: leave. will екінші бөлікте тұрады.") },
        { text: "will leave", correct: false, outcome: "“If we will leave now…” Arman laughed: “Two wills in one sentence? One is enough!” They lost a minute.", why: t("После if не ставим will, хотя речь о будущем.", "Сөз болашақ туралы болса да, if сөзінен кейін will қойылмайды.") },
        { text: "left", correct: false, outcome: "“If we left now…” Arman sat down again: “So you are only dreaming about it?”", why: t("If we left — это нереальная ситуация. А у них настоящий план.", "If we left — шынайы емес жағдай. Ал олардың жоспары шынайы.") },
      ],
    },
    { type: "p", text: "They ran down the stairs. Dina was tired. “If we [[miss]] the bus, we [[will walk]] home for three hours,” said Arman. “And if you [[stop]], I [[won't wait]] for you!”" },
    { type: "note", text: t("won't = will not. Отрицание тоже стоит в части без if.", "won't = will not. Болымсыз түрі де if жоқ бөлікте тұрады.") },
    {
      type: "choice",
      prompt: "The driver was closing the doors. “Please wait! If you wait one minute, we ___ you a hot tea!”",
      options: [
        { text: "will buy", correct: true, outcome: "“If you [[wait]] one minute, we [[will buy]] you a hot tea!” The driver smiled and opened the doors.", why: t("Результат в будущем → will buy.", "Болашақтағы нәтиже → will buy.") },
        { text: "bought", correct: false, outcome: "“If you wait, we bought you a tea!” The driver looked around: “You bought it? Where is it?”", why: t("bought — прошедшее, чай ещё не куплен.", "bought — өткен шақ, шай әлі сатып алынған жоқ.") },
        { text: "buy yesterday", correct: false, outcome: "“We buy yesterday you a tea!” The driver did not understand and looked at his watch.", why: t("О будущем говорим will + глагол.", "Болашақ туралы will + етістік арқылы айтамыз.") },
      ],
    },
    { type: "p", text: "The bus was warm. Snow was falling outside. “If we [[come]] here next week,” said Dina, “we [[will go]] home at seven.” Arman was already asleep." },
  ],
  glossary: [
    { word: "skating", ru: "катались на коньках", kk: "коньки теуіп жүрді" },
    { word: "snowflakes", ru: "снежинки", kk: "қар ұшқындары" },
    { word: "nodded", ru: "кивнул", kk: "басын изеді" },
    { word: "miss", ru: "опоздать, пропустить", kk: "үлгермей қалу" },
  ],
  questions: [
    { q: "What will happen if it snows all night?", options: ["They will close the road", "The bus will be free", "Dina will skate again"], answer: 0, why: t("If it snows all night, they will close the road.", "If it snows all night, they will close the road.") },
    { q: "Why did the driver open the doors?", options: ["It was nine o'clock", "They promised him tea", "He knew Arman"], answer: 1, why: t("If you wait one minute, we will buy you a hot tea!", "If you wait one minute, we will buy you a hot tea!") },
    { q: "Choose the correct sentence.", options: ["If it will rain, I will stay at home.", "If it rains, I will stay at home.", "If it rains, I stayed at home."], answer: 1, why: t("После if — Present Simple, во второй части — will.", "if сөзінен кейін — Present Simple, екінші бөлікте — will.") },
  ],
};

const second: Story = {
  format: "fairytale",
  topic: "Second Conditional",
  level: "B1",
  title: "The Shepherd and the Golden Fish",
  rule: t(
    "Second Conditional: If + Past Simple, … would + глагол — мечта или нереальная ситуация сейчас. Форма прошедшая, а смысл — «сейчас, но не по-настоящему».",
    "Second Conditional: If + Past Simple, … would + етістік — арман немесе қазіргі шынайы емес жағдай. Формасы өткен шақ, ал мағынасы — «қазір, бірақ шын емес».",
  ),
  chapter: 1,
  passport: {
    characters: ["Kairat, a poor shepherd", "a golden fish", "Kairat's old horse"],
    setting: "A blue lake in the Kazakh steppe, long ago",
    summary: "Kairat caught a golden fish that asked him what he would do with a wish. He imagined being rich, being a khan and being a bird. In the end he understood he already had a good life, let the fish go and asked for rain for everybody.",
  },
  blocks: [
    { type: "p", text: "Long ago a poor shepherd called Kairat lived by a blue lake. One morning he caught a golden fish. “Let me go,” said the fish, “and I will give you one wish. But first tell me: what [[would]] you [[do]] if you [[had]] a lot of gold?”" },
    { type: "p", text: "Kairat sat down on the grass. “If I [[had]] a lot of gold, I [[would build]] a big white house.” — “And who [[would live]] there?” asked the fish. Kairat thought about it. He lived alone, and the house was suddenly very empty." },
    { type: "note", text: t("Золота у него нет. had здесь не «прошлое», а «представим на минуту».", "Оның алтыны жоқ. Мұндағы had — «өткен шақ» емес, «бір сәтке елестетейік».") },
    { type: "p", text: "“If I [[were]] a khan,” he said, “everybody [[would listen]] to me.” — “If you [[were]] a khan,” said the fish, “you [[wouldn't sleep]] at night. Khans have many enemies.”" },
    { type: "note", text: t("С if обычно говорят were для всех: if I were, if he were.", "if сөзімен әдетте барлық жақта were айтылады: if I were, if he were.") },
    { type: "p", text: "“Then a bird! If I [[could]] fly, I [[would see]] the whole steppe.” His old horse looked at him sadly. “And if you [[flew]] away,” said the fish, “who [[would feed]] your horse?”" },
    { type: "p", text: "Kairat laughed. The sun was warm, the horse was near, and there was bread in his bag. “My life is not so bad,” he said. He put the fish back into the water. “I wish for rain, for all the people here.” And that evening it rained." },
  ],
  glossary: [
    { word: "shepherd", ru: "пастух", kk: "шопан" },
    { word: "steppe", ru: "степь", kk: "дала" },
    { word: "enemies", ru: "враги", kk: "жаулар" },
    { word: "feed", ru: "кормить", kk: "тамақтандыру" },
  ],
  questions: [
    { q: "Does Kairat have a lot of gold?", options: ["Yes", "No"], answer: 1, why: t("If I had a lot of gold… — он только представляет.", "If I had a lot of gold… — ол тек елестетіп отыр.") },
    { q: "Why wouldn't a khan sleep at night?", options: ["He has many enemies", "He has a big house", "He is hungry"], answer: 0, why: t("Khans have many enemies.", "Khans have many enemies.") },
    { q: "Choose the correct sentence.", options: ["If I would be rich, I travelled a lot.", "If I were rich, I would travel a lot.", "If I am rich, I would travel a lot."], answer: 1, why: t("If + Past Simple (were), вторая часть — would travel.", "If + Past Simple (were), екінші бөлік — would travel.") },
  ],
};

const passive: Story = {
  format: "mystery",
  topic: "The Passive",
  level: "B1",
  title: "The Painting Was Stolen Twice",
  rule: t(
    "Пассив: be + 3-я форма (is made, was stolen). Нужен, когда важно, ЧТО случилось, а кто это сделал — неизвестно или неважно.",
    "Ырықсыз етіс: be + 3-ші форма (is made, was stolen). НЕ болғаны маңызды, ал кім істегені белгісіз не маңызды емес болғанда қолданылады.",
  ),
  chapter: 1,
  passport: {
    characters: ["Detective Asem Tulegenova", "Mr Orazov, the gallery owner", "Ruslan, a young guard"],
    setting: "A small art gallery in Astana, on Monday morning",
    summary: "A painting was stolen from a gallery. The owner said it was painted in 1950, but the empty wall was freshly painted and the frame was made last week. Detective Asem understood that the stolen painting was a copy and the owner had sold the real one.",
  },
  blocks: [
    { type: "p", text: "“My best painting [[was stolen]] last night!” cried Mr Orazov, the owner of the gallery. Detective Asem Tulegenova looked at the empty wall. The window [[was broken]], and a picture frame was lying on the floor." },
    { type: "note", text: t("Кто украл — пока неизвестно. Поэтому не «Somebody stole», а was stolen.", "Кім ұрлағаны әзірге белгісіз. Сондықтан «Somebody stole» емес, was stolen.") },
    { type: "p", text: "“It is very old,” said the owner. “It [[was painted]] in 1950 and it [[was bought]] by my grandfather.” Ruslan, the guard, was pale. “All the doors [[are locked]] at ten,” he said. “Every night. I check them.”" },
    { type: "p", text: "Asem picked up the frame. There was a small label on the back. “This frame [[was made]] in Astana,” she read, “last week.” Mr Orazov said nothing." },
    { type: "p", text: "Then she looked under the window. There was no glass on the floor inside. All the glass was outside, in the snow. “So the window [[was broken]] from the inside,” said Asem quietly." },
    { type: "p", text: "She turned to the owner. “An old painting in a new frame. A window that [[was opened]] by nobody from the street. Mr Orazov, the real painting [[was sold]] a long time ago, wasn't it? Only a copy [[was stolen]] last night. By you.”" },
  ],
  glossary: [
    { word: "gallery", ru: "галерея", kk: "галерея" },
    { word: "frame", ru: "рама", kk: "жақтау" },
    { word: "label", ru: "этикетка", kk: "жапсырма" },
    { word: "pale", ru: "бледный", kk: "бозарған" },
  ],
  questions: [
    { q: "When was the frame made?", options: ["In 1950", "Last week", "Last night"], answer: 1, why: t("This frame was made in Astana, last week.", "This frame was made in Astana, last week.") },
    { q: "What was the clue at the window?", options: ["The glass was outside, so it was broken from the inside", "The glass was inside, so it was broken from the street", "The window was open"], answer: 0, why: t("Стекло лежало снаружи — значит, окно разбили изнутри.", "Шыны сыртта жатты — демек, терезе іштен сындырылған.") },
    { q: "Choose the correct sentence.", options: ["The painting stole last night.", "The painting was stolen last night.", "The painting was stole last night."], answer: 1, why: t("was + 3-я форма: stolen.", "was + 3-ші форма: stolen.") },
  ],
};

const reported: Story = {
  format: "classic",
  topic: "Reported Speech",
  level: "B1",
  title: "What Grandmother Really Said",
  rule: t(
    "Косвенная речь: пересказываем чужие слова и сдвигаем время на шаг назад: “I am tired” → She said she was tired.",
    "Төлеу сөз: біреудің сөзін жеткізгенде шақты бір саты артқа жылжытамыз: “I am tired” → She said she was tired.",
  ),
  chapter: 1,
  passport: {
    characters: ["Grandmother Zeinep", "Madi, her grandson", "Aunt Gulnar", "Uncle Bolat"],
    setting: "A big family in Taraz, one Sunday",
    summary: "Grandmother said she was a little tired. The words went from person to person and changed every time, until the whole family thought she was very ill. They all came with food, and grandmother was happy to see them.",
  },
  blocks: [
    { type: "p", text: "On Sunday morning grandmother Zeinep phoned her grandson Madi. “I am a little tired,” she said. “I don't want to cook today.”" },
    { type: "p", text: "Madi phoned Aunt Gulnar. “Grandmother [[said she was]] very tired,” he told her. “She [[said she didn't want]] to eat.”" },
    { type: "note", text: t("am → was, don't want → didn't want: время ушло на шаг назад. А cook Мади перепутал с eat!", "am → was, don't want → didn't want: шақ бір саты артқа жылжыды. Ал cook сөзін Мәди eat деп шатастырды!") },
    { type: "p", text: "Aunt Gulnar phoned Uncle Bolat. “Madi [[told me she was]] ill! He [[said she couldn't]] eat anything.” Uncle Bolat phoned everybody. “Gulnar [[said that grandmother needed]] a doctor!”" },
    { type: "p", text: "At two o'clock twenty people were standing at the old green door in Taraz. They had soup, fruit, medicine and a doctor. Grandmother opened the door in her best dress." },
    { type: "p", text: "“Ill? Me?” She laughed. “I [[told Madi I was]] a little tired. I [[said I didn't want]] to cook.” She looked at the soup and the fruit. “And now I don't have to. Come in, all of you!”" },
    { type: "note", text: t("told + кому (told Madi), а said — без «кому».", "told + кімге (told Madi), ал said — «кімге» сөзінсіз.") },
  ],
  glossary: [
    { word: "ill", ru: "больна", kk: "ауру" },
    { word: "medicine", ru: "лекарство", kk: "дәрі" },
    { word: "grandson", ru: "внук", kk: "немере" },
  ],
  questions: [
    { q: "What did grandmother really say?", options: ["“I am ill.”", "“I am a little tired.”", "“I need a doctor.”"], answer: 1, why: t("Она сказала: I am a little tired.", "Ол айтты: I am a little tired.") },
    { q: "How many people came?", options: ["Two", "Ten", "Twenty"], answer: 2, why: t("Twenty people were standing at the door.", "Twenty people were standing at the door.") },
    { q: "“I like tea.” What did he say?", options: ["He said he liked tea.", "He told he likes tea.", "He said me he liked tea."], answer: 0, why: t("like → liked; said — без «кому».", "like → liked; said — «кімге» сөзінсіз.") },
  ],
};

const usedTo: Story = {
  format: "metaphor",
  topic: "used to",
  level: "B1",
  title: "The Bench That Remembered Everything",
  rule: t(
    "used to + глагол — раньше так было всегда или часто, а теперь нет. Вопрос и отрицание: did … use to, didn't use to.",
    "used to + етістік — бұрын үнемі не жиі солай болған, ал қазір олай емес. Сұрақ пен болымсыз түрі: did … use to, didn't use to.",
  ),
  chapter: 1,
  passport: {
    characters: ["an old bench in Panfilov Park", "Sabina, a woman with a laptop", "Marat, a man with a chess board"],
    setting: "Panfilov Park in Almaty, on an autumn afternoon",
    summary: "An old bench remembers how life in the park used to be. Marat used to play chess there with his friend every day. Sabina closes her laptop and asks him to teach her, so the bench has chess players again.",
  },
  blocks: [
    { type: "p", text: "I am an old bench in Panfilov Park. I have been here for sixty years, and I remember everything. People [[used to talk]] to each other here. Now they talk to their phones." },
    { type: "p", text: "Do you see that man with the grey hat? That is Marat. He [[used to come]] every day with his friend Oleg. They [[used to play]] chess on me from lunch until dark. Then Oleg moved to another city." },
    { type: "note", text: t("used to — картинка из прошлого, которой больше нет: играли каждый день, а теперь не играют.", "used to — енді жоқ өткеннің суреті: күн сайын ойнайтын, ал қазір ойнамайды.") },
    { type: "p", text: "Today a young woman is sitting next to him. Her name is Sabina, and she is working on her laptop. “[[Did]] you [[use to]] come here as a child?” Marat asks her suddenly." },
    { type: "p", text: "Sabina looks up. “Yes! My father [[used to buy]] me ice cream at that corner. I [[didn't use to]] be so busy.” She is quiet for a moment. Then she sees the old chess board in his bag." },
    { type: "note", text: t("После did и didn't пишем use to, без d: прошедшее уже в did.", "did және didn't сөздерінен кейін use to деп, d-сіз жазамыз: өткен шақ did ішінде тұр.") },
    { type: "p", text: "She closes the laptop. “Can you teach me?” Marat puts the pieces on my old wood, slowly, one by one. I [[used to think]] those days were gone. I was wrong." },
  ],
  glossary: [
    { word: "bench", ru: "скамейка", kk: "орындық" },
    { word: "chess", ru: "шахматы", kk: "шахмат" },
    { word: "pieces", ru: "фигуры", kk: "фигуралар" },
    { word: "suddenly", ru: "вдруг", kk: "кенет" },
  ],
  questions: [
    { q: "Does Marat play chess with Oleg now?", options: ["Yes, every day", "No, he did it in the past"], answer: 1, why: t("used to play — раньше играли, теперь нет.", "used to play — бұрын ойнайтын, қазір ойнамайды.") },
    { q: "What did Sabina's father use to buy?", options: ["Ice cream", "Chess boards", "Flowers"], answer: 0, why: t("My father used to buy me ice cream.", "My father used to buy me ice cream.") },
    { q: "Choose the correct sentence.", options: ["I didn't used to like tea.", "I didn't use to like tea.", "I don't used to like tea."], answer: 1, why: t("После didn't — use to без d.", "didn't сөзінен кейін — use to, d-сіз.") },
  ],
};

const modals: Story = {
  format: "branching",
  topic: "must, have to, should",
  level: "A2",
  title: "Madina's First Day",
  rule: t(
    "must / have to — обязан, выбора нет. should — совет. mustn't — нельзя, а don't have to — не обязательно.",
    "must / have to — міндетті, таңдау жоқ. should — кеңес. mustn't — болмайды, ал don't have to — міндетті емес.",
  ),
  chapter: 1,
  passport: {
    characters: ["Madina, a new nurse", "Mr Saparov, the head doctor", "Lena, a friendly nurse"],
    setting: "A hospital in Karaganda, early in the morning",
    summary: "Madina started her first job as a nurse. She learned what she must do, what she mustn't do and what she doesn't have to do. At the end of the day the head doctor told her she should be proud.",
  },
  blocks: [
    { type: "p", text: "It was Madina's first day at the hospital in Karaganda. “Good morning,” said Lena, an older nurse. “There are three rules. You [[must wash]] your hands. You [[have to wear]] a white coat. And you [[mustn't run]].”" },
    {
      type: "choice",
      prompt: "Madina took out her sandwich. “Can I eat it next to the patients?” — “No! You ___ eat here. It is dangerous for them.”",
      options: [
        { text: "mustn't", correct: true, outcome: "“You [[mustn't eat]] here.” Madina put the sandwich back in her bag.", why: t("mustn't = нельзя, запрещено.", "mustn't = болмайды, тыйым салынған.") },
        { text: "don't have to", correct: false, outcome: "“You don't have to eat here.” Madina smiled: “I know, but I want to!” She took a bite, and Lena turned white.", why: t("don't have to = не обязательно, но можно. А здесь — запрет.", "don't have to = міндетті емес, бірақ болады. Ал мұнда — тыйым.") },
        { text: "should", correct: false, outcome: "“You should eat here.” So Madina sat down on the patient's bed and began her lunch.", why: t("should — это совет так сделать!", "should — солай істе деген кеңес!") },
      ],
    },
    { type: "p", text: "At eleven an old man was sitting alone in the corridor. “He is worried,” said Lena. “You [[should talk]] to him. It helps.” Madina sat next to him, and soon he was laughing." },
    {
      type: "choice",
      prompt: "At six o'clock Lena took her bag. “Go home, Madina. You ___ stay. The night nurse is here.”",
      options: [
        { text: "don't have to", correct: true, outcome: "“You [[don't have to stay]].” Madina looked at the clock. The day was over already!", why: t("don't have to = можно не делать.", "don't have to = істемесе де болады.") },
        { text: "mustn't", correct: false, outcome: "“You mustn't stay!” Madina was afraid: “Why? Did I do something wrong?”", why: t("mustn't = запрещено. Лена хотела сказать другое: «не обязательно».", "mustn't = тыйым салынған. Лена басқа нәрсе айтқысы келді: «міндетті емес».") },
        { text: "must", correct: false, outcome: "“You must stay.” Madina took off her coat again and worked all night.", why: t("must = обязана остаться.", "must = қалуға міндетті.") },
      ],
    },
    { type: "p", text: "Mr Saparov, the head doctor, met her at the door. “The old man told me about you,” he said. “You [[should be]] proud.”" },
  ],
  glossary: [
    { word: "nurse", ru: "медсестра", kk: "мейіргер" },
    { word: "patients", ru: "пациенты", kk: "науқастар" },
    { word: "worried", ru: "встревожен", kk: "алаңдаулы" },
    { word: "proud", ru: "гордый", kk: "мақтан тұтатын" },
  ],
  questions: [
    { q: "What must Madina wear?", options: ["A white coat", "A hat", "Her own clothes"], answer: 0, why: t("You have to wear a white coat.", "You have to wear a white coat.") },
    { q: "“You don't have to stay.” Can she stay?", options: ["No, it is not allowed", "Yes, but it is not necessary"], answer: 1, why: t("don't have to = не обязательно.", "don't have to = міндетті емес.") },
    { q: "Give advice: “You look tired. You ___ go to bed.”", options: ["mustn't", "should", "don't have to"], answer: 1, why: t("Совет → should.", "Кеңес → should.") },
  ],
};

const comparatives: Story = {
  format: "fairytale",
  topic: "Comparatives and superlatives",
  level: "A2",
  title: "The Biggest Mountain in the World",
  rule: t(
    "Сравниваем двоих: taller than, more beautiful than. Самый-самый из всех: the tallest, the most beautiful. Исключения: good → better → the best.",
    "Екеуін салыстырамыз: taller than, more beautiful than. Бәрінен асқан: the tallest, the most beautiful. Ерекше түрлер: good → better → the best.",
  ),
  chapter: 1,
  passport: {
    characters: ["Khan Tengri, a proud mountain", "a small hill", "a tired traveller"],
    setting: "The mountains of Kazakhstan, a long time ago",
    summary: "A proud mountain said it was the biggest and the best. A tired traveller came in a storm, but the mountain was too cold and too high. The small hill gave him a warm place, and everyone understood that the biggest is not always the best.",
  },
  blocks: [
    { type: "p", text: "Once upon a time the great mountain Khan Tengri woke up and looked around. “I am [[taller than]] all of you,” he said to the other mountains. “I am [[the tallest]] and [[the most beautiful]]!”" },
    { type: "note", text: t("Короткое слово: tall → taller → the tallest. Длинное: beautiful → more beautiful → the most beautiful.", "Қысқа сөз: tall → taller → the tallest. Ұзын сөз: beautiful → more beautiful → the most beautiful.") },
    { type: "p", text: "A small green hill was standing next to him. “You are right,” said the hill. “You are [[bigger than]] me. But I am [[warmer]].” Khan Tengri laughed so loudly that snow fell from his head." },
    { type: "p", text: "That night there was a terrible storm. It was [[worse than]] all the storms of that winter. A tired traveller came. He looked up at Khan Tengri. “Too high,” he said. “Too cold.”" },
    { type: "note", text: t("bad → worse → the worst: это слово меняется целиком.", "bad → worse → the worst: бұл сөз толық өзгереді.") },
    { type: "p", text: "Then he saw the hill. Behind it the wind was [[quieter]] and the ground was [[softer]]. The traveller made a small fire and slept until morning." },
    { type: "p", text: "“Thank you,” he said to the hill. “This was [[the best]] night of my journey.” Khan Tengri was silent for a long time. “Maybe,” he said at last, “[[the biggest]] is not always [[the best]].”" },
  ],
  glossary: [
    { word: "hill", ru: "холм", kk: "төбе" },
    { word: "storm", ru: "буря", kk: "боран" },
    { word: "traveller", ru: "путник", kk: "жолаушы" },
    { word: "journey", ru: "путешествие", kk: "сапар" },
  ],
  questions: [
    { q: "Who is warmer?", options: ["Khan Tengri", "The small hill"], answer: 1, why: t("Холм сказал: But I am warmer.", "Төбе айтты: But I am warmer.") },
    { q: "Why did the traveller sleep behind the hill?", options: ["The wind was quieter there", "The hill was the tallest", "He liked snow"], answer: 0, why: t("Behind it the wind was quieter.", "Behind it the wind was quieter.") },
    { q: "Choose the correct sentence.", options: ["She is more tall than me.", "She is taller than me.", "She is the taller than me."], answer: 1, why: t("Короткое слово: tall + er + than.", "Қысқа сөз: tall + er + than.") },
  ],
};

const future: Story = {
  format: "messenger",
  topic: "will and going to",
  level: "A2",
  title: "Mum's Birthday Chat",
  rule: t(
    "going to — решили заранее, это план. will — решили прямо сейчас, пока говорим, или просто думаем о будущем.",
    "going to — алдын ала шешілген, бұл жоспар. will — дәл қазір, сөйлеп тұрып шешілді немесе болашақ туралы ой.",
  ),
  chapter: 1,
  passport: {
    characters: ["Aigerim", "Sanzhar, her brother", "Mum"],
    setting: "A family chat, two days before Mum's birthday",
    summary: "Aigerim and Sanzhar planned a surprise dinner for Mum. Sanzhar offered to bring the cake, then the plates and the music. In the end they saw that Mum was in the chat all the time.",
  },
  blocks: [
    { type: "p", text: "Thursday, 20:15. Aigerim opens the family chat." },
    { type: "msg", from: "Aigerim", me: true, text: "Sanzhar! It's Mum's birthday on Saturday. I[['m going to cook]] a big dinner 🎂" },
    { type: "note", text: t("Айгерим решила это ещё до чата → going to.", "Айгерім мұны чатқа дейін шешіп қойған → going to.") },
    { type: "msg", from: "Sanzhar", text: "Oh no, I forgot! OK, I[['ll bring]] the cake!" },
    { type: "note", text: t("Санжар решил это прямо сейчас, в чате → I'll.", "Санжар мұны дәл қазір, чатта шешті → I'll.") },
    { type: "msg", from: "Aigerim", me: true, text: "Great. We don't have enough plates." },
    { type: "msg", from: "Sanzhar", text: "No problem, I[['ll buy]] some tomorrow. [[Are]] you [[going to invite]] Aunt Saule?" },
    { type: "msg", from: "Aigerim", me: true, text: "Yes, I called her yesterday. She[['s going to sing]] 😅" },
    { type: "msg", from: "Sanzhar", text: "Then I[['ll bring]] headphones 😂 Do you think Mum [[will be]] surprised?" },
    { type: "msg", from: "Aigerim", me: true, text: "Of course! She [[won't guess]] anything." },
    { type: "msg", from: "Mum", text: "Children, this is the FAMILY chat. I am here ❤️ I[['ll be]] very surprised, I promise!" },
  ],
  glossary: [
    { word: "enough", ru: "достаточно", kk: "жеткілікті" },
    { word: "invite", ru: "пригласить", kk: "шақыру" },
    { word: "guess", ru: "догадаться", kk: "болжап білу" },
    { word: "promise", ru: "обещаю", kk: "уәде беремін" },
  ],
  questions: [
    { q: "Who had a plan before the chat?", options: ["Aigerim", "Sanzhar"], answer: 0, why: t("I'm going to cook — решила заранее.", "I'm going to cook — алдын ала шешкен.") },
    { q: "Why does Mum know about the surprise?", options: ["Aunt Saule told her", "She is in the same chat", "She saw the cake"], answer: 1, why: t("This is the FAMILY chat. I am here.", "This is the FAMILY chat. I am here.") },
    { q: "The phone is ringing. What do you say?", options: ["I'll answer it!", "I'm going to answer it since Monday!", "I answer it yesterday!"], answer: 0, why: t("Решили в этот момент → I'll.", "Дәл осы сәтте шештіңіз → I'll.") },
  ],
};

const present: Story = {
  format: "messenger",
  topic: "Present Simple vs Present Continuous",
  level: "A2",
  title: "Where Is the Cat?",
  rule: t(
    "Present Simple — обычно, каждый день: He sleeps on the sofa. Present Continuous (am / is / are + -ing) — прямо сейчас: He is sleeping.",
    "Present Simple — әдетте, күн сайын: He sleeps on the sofa. Present Continuous (am / is / are + -ing) — дәл қазір: He is sleeping.",
  ),
  chapter: 1,
  passport: {
    characters: ["Kamila", "Dias, her husband", "Barsik, their cat"],
    setting: "A chat between two offices in Aktobe, at lunch time",
    summary: "Kamila is at home and cannot find Barsik the cat. Dias tells her what the cat usually does. At last Dias finds the cat: it is sleeping in his work bag at the office.",
  },
  blocks: [
    { type: "p", text: "Tuesday, 13:05. Kamila writes to her husband." },
    { type: "msg", from: "Kamila", me: true, text: "Dias, I[['m looking]] for Barsik. He isn't on the sofa!" },
    { type: "msg", from: "Dias", text: "Strange. He always [[sleeps]] on the sofa at one o'clock. Look in the kitchen." },
    { type: "note", text: t("always sleeps — привычка кота. I'm looking — то, что Камила делает прямо сейчас.", "always sleeps — мысықтың әдеті. I'm looking — Камила дәл қазір істеп жатқан іс.") },
    { type: "msg", from: "Kamila", me: true, text: "I[['m standing]] in the kitchen now. His food is still here. He never [[leaves]] his food!" },
    { type: "msg", from: "Dias", text: "[[Is]] the washing machine [[working]]? He [[likes]] warm places." },
    { type: "msg", from: "Kamila", me: true, text: "Very funny. It[['s not working]]. I checked 😼" },
    { type: "msg", from: "Dias", text: "Wait. My bag [[is moving]]." },
    { type: "msg", from: "Kamila", me: true, text: "WHAT?" },
    { type: "msg", from: "Dias", text: "He[['s sleeping]] in my bag. At my office. My boss [[is taking]] photos of him right now 😂" },
    { type: "note", text: t("right now, now — подсказка: Present Continuous. always, never, every day — Present Simple.", "right now, now — белгі: Present Continuous. always, never, every day — Present Simple.") },
  ],
  glossary: [
    { word: "strange", ru: "странно", kk: "қызық, таңғаларлық" },
    { word: "washing machine", ru: "стиральная машина", kk: "кір жуғыш машина" },
    { word: "boss", ru: "начальник", kk: "бастық" },
  ],
  questions: [
    { q: "Where does Barsik usually sleep?", options: ["In a bag", "On the sofa", "In the kitchen"], answer: 1, why: t("He always sleeps on the sofa.", "He always sleeps on the sofa.") },
    { q: "Where is Barsik now?", options: ["At Dias's office", "In the washing machine", "On the street"], answer: 0, why: t("He's sleeping in my bag. At my office.", "He's sleeping in my bag. At my office.") },
    { q: "Choose the correct sentence.", options: ["I am drinking tea every morning.", "I drink tea every morning.", "I drinks tea every morning."], answer: 1, why: t("every morning — привычка → Present Simple.", "every morning — әдет → Present Simple.") },
  ],
};

const pastSimple: Story = {
  format: "classic",
  topic: "Past Simple",
  level: "A2",
  title: "The Wrong Suitcase",
  rule: t(
    "Past Simple — действие закончилось в прошлом. Правильные глаголы: + ed (opened). Неправильные: своя форма (went, took). Вопрос и отрицание: did, didn't + начальная форма.",
    "Past Simple — іс өткенде аяқталған. Дұрыс етістіктер: + ed (opened). Бұрыс етістіктер: өз формасы бар (went, took). Сұрақ пен болымсыз түрі: did, didn't + бастапқы форма.",
  ),
  chapter: 1,
  passport: {
    characters: ["Yerbol, an engineer from Atyrau", "Laura, a musician"],
    setting: "The airport and a hotel in Almaty",
    summary: "Yerbol took the wrong suitcase at the airport and found a violin in it. He phoned the owner, Laura, and brought it to her concert. She invited him to stay and listen.",
  },
  blocks: [
    { type: "p", text: "Yerbol [[flew]] from Atyrau to Almaty on Friday. At the airport he [[took]] his black suitcase and [[went]] to the hotel. He [[was]] tired and [[didn't look]] at the name on it." },
    { type: "note", text: t("fly → flew, take → took, go → went. А после didn't глагол снова обычный: didn't look.", "fly → flew, take → took, go → went. Ал didn't сөзінен кейін етістік қайтадан бастапқы түрде: didn't look.") },
    { type: "p", text: "In his room he [[opened]] the suitcase. There were no shirts in it. He [[saw]] a violin and a red dress. “This is not my suit,” he [[said]]." },
    { type: "p", text: "He [[found]] a phone number inside and [[called]]. “You have my violin!” [[cried]] a woman. “My concert starts in one hour. [[Did]] you [[open]] it?” — “Yes, sorry,” [[answered]] Yerbol. “Where are you?”" },
    { type: "p", text: "He [[ran]] to the street and [[stopped]] a taxi. The driver [[drove]] very fast. At five to seven Laura [[put on]] the red dress, and at seven she [[played]]." },
    { type: "p", text: "Yerbol [[didn't go]] back to the hotel. He [[sat]] in the first row in his old travel shirt and [[listened]]. It [[was]] the best mistake of his life." },
  ],
  glossary: [
    { word: "suitcase", ru: "чемодан", kk: "шабадан" },
    { word: "violin", ru: "скрипка", kk: "скрипка" },
    { word: "row", ru: "ряд", kk: "қатар" },
    { word: "mistake", ru: "ошибка", kk: "қателік" },
  ],
  questions: [
    { q: "What did Yerbol find in the suitcase?", options: ["His shirts", "A violin and a dress", "A laptop"], answer: 1, why: t("He saw a violin and a red dress.", "He saw a violin and a red dress.") },
    { q: "Where did he go in the taxi?", options: ["To Laura's concert", "To the airport", "To Atyrau"], answer: 0, why: t("Он привёз скрипку Лауре перед концертом.", "Ол скрипканы Лаураға концерт алдында әкелді.") },
    { q: "Choose the correct sentence.", options: ["He didn't went home.", "He didn't go home.", "He not went home."], answer: 1, why: t("После didn't — начальная форма: go.", "didn't сөзінен кейін — бастапқы форма: go.") },
  ],
};

export type Grammar =
  | "present" | "past-simple" | "future" | "plans" | "present-perfect" | "past-continuous" | "past-perfect" | "articles"
  | "comparatives" | "modals" | "used-to" | "first" | "second" | "third" | "passive" | "reported";

export const READY: Record<Grammar, Story> = {
  present,
  "past-simple": pastSimple,
  future,
  plans: STORY_SAMPLES.messenger,
  "present-perfect": STORY_SAMPLES.branching,
  "past-continuous": STORY_SAMPLES.mystery,
  "past-perfect": STORY_SAMPLES.classic,
  articles: STORY_SAMPLES.fairytale,
  comparatives,
  modals,
  "used-to": usedTo,
  first,
  second,
  third: STORY_SAMPLES.metaphor,
  passive,
  reported,
};

/** What the student can tap instead of typing: every topic here has a ready story. */
export const READY_TOPICS: L10n[] = [
  t("Если… (conditionals)", "Егер… (conditionals)"),
  t("Past Simple", "Past Simple"),
  t("Present Perfect или Past Simple", "Present Perfect пе, Past Simple ме"),
  t("Present Simple и Continuous", "Present Simple және Continuous"),
  t("will и going to", "will және going to"),
  t("Планы: I'm meeting…", "Жоспарлар: I'm meeting…"),
  t("Past Continuous", "Past Continuous"),
  t("Past Perfect", "Past Perfect"),
  t("a / an / the", "a / an / the"),
  t("must, have to, should", "must, have to, should"),
  t("Сравнения: bigger, the best", "Салыстыру: bigger, the best"),
  t("used to", "used to"),
  t("Пассив", "Ырықсыз етіс"),
  t("Косвенная речь", "Төлеу сөз"),
];

const CONDITIONALS: [RegExp, Grammar[]][] = [
  [/wish|if only|zero|нулев|нөл|mixed|смешанн|аралас/, []],
  [/third|3rd|\b3\b|трет|үшінші|would have|if .*\bhad\b/, ["third"]],
  [/second|2nd|\b2\b|втор|екінші|if i were|would/, ["second"]],
  [/first|1st|\b1\b|перв|бірінші|\bwill\b/, ["first"]],
  [/если бы/, ["second", "third"]],
  [/./, ["first", "second", "third"]],
];

/** First match wins, so the narrow topics stand above the wide ones. An empty list = we know the topic, but have no story. */
const TOPICS: [RegExp, Grammar[]][] = [
  [/wish|if only/, []],
  [/passive|пассив|страдат|ырықсыз/, ["passive"]],
  [/reported|indirect speech|косвенн|төлеу/, ["reported"]],
  [/perfect (cont|prog)/, []],
  [/past perf|had done|предпрошедш/, ["past-perfect"]],
  [/future perf|future cont/, []],
  [/perfect|перфект|have done/, ["present-perfect"]],
  [/used to/, ["used-to"]],
  [/past (cont|prog)|(was|were) \w+ing|прошедш\S* (длит|продолж)/, ["past-continuous"]],
  [/going to|\bwill\b/, ["future"]],
  [/plan|план|жоспар|\bmeeting\b|cont\S* for (the )?future/, ["plans"]],
  [/future|будущ|болашақ|келер шақ/, ["future", "plans"]],
  [/compar|superlat|сравн|салыстыр|\bthan\b/, ["comparatives"]],
  [/\bmust|should|have to|has to|modal|модальн|модаль/, ["modals"]],
  [/articl|артикл|\ban\b|\ba ?[/,] ?an\b|\ba ?[/,] ?the\b/, ["articles"]],
  [/past simple|simple past|past tense|past indef|irregular|неправильн|прошедш|өткен шақ|бұрыс етіст|\bdid\b/, ["past-simple"]],
  [/present|настоящ|осы шақ|\bdoes\b/, ["present"]],
];

/** Which ready topics fit the student's own words: «conditions», «если бы», «Past Perfect». Empty = nothing ready. */
export function grammarOf(words: string): Grammar[] {
  const s = words.toLowerCase().replace(/[\s_-]+/g, " ").trim();
  if (/condi[tc]|услов|шартты/.test(s)) return CONDITIONALS.find(([re]) => re.test(s))?.[1] ?? [];
  const hit = TOPICS.find(([re]) => re.test(s));
  if (hit) return hit[1];
  return /\bif\b|\bwould\b|если|егер/.test(s) ? (CONDITIONALS.find(([re]) => re.test(s))?.[1] ?? []) : [];
}

const LEVELS = ["A1", "A2", "B1", "B2", "C1"];

/** The ready story on the student's grammar: the nearest level, then the format they would like. Null when there is none. */
export function readyStory(a: Answers): Story | null {
  const far = (s: Story) => Math.abs(LEVELS.indexOf(s.level) - LEVELS.indexOf(a.level));
  const like = pickFormat(a);
  const fit = grammarOf(a.topic).map((g) => READY[g]);
  return fit.sort((x, y) => far(x) - far(y) || Number(y.format === like) - Number(x.format === like))[0] ?? null;
}
