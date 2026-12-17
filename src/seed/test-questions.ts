/**
 * Starter level-test bank (A1–C1, vocabulary and grammar; B2 and C1 added 2026-12-17). Draft for the methodist to review: the Kazakh explanations
 * need a native speaker. Listening questions come when audio is recorded. `a` = index of the right option.
 */
type Q = { code: string; section: 'vocab' | 'grammar'; level: 'A1' | 'A2' | 'B1' | 'B2' | 'C1'; q: string; o: string[]; a: number; tags?: string[]; kk: string; ru: string };

export const testQuestionsSeed: Q[] = [
  // A1 vocabulary
  { code: 'pl-a1-v-01', section: 'vocab', level: 'A1', q: 'My mother’s brother is my …', o: ['uncle', 'cousin', 'aunt', 'nephew'], a: 0, kk: 'Ананың ағасы — uncle.', ru: 'Брат мамы — uncle (дядя).' },
  { code: 'pl-a1-v-02', section: 'vocab', level: 'A1', q: 'We eat breakfast in the …', o: ['evening', 'morning', 'night', 'afternoon'], a: 1, kk: 'Таңғы ас — morning.', ru: 'Завтрак — утром (morning).' },
  { code: 'pl-a1-v-03', section: 'vocab', level: 'A1', q: 'It is cold. Put on your …', o: ['shorts', 'sunglasses', 'coat', 'sandals'], a: 2, kk: 'Суықта — coat (пальто).', ru: 'В холод надевают coat (пальто).' },
  { code: 'pl-a1-v-04', section: 'vocab', level: 'A1', q: 'Seven, eight, nine, …', o: ['eleven', 'twenty', 'ten', 'six'], a: 2, kk: 'Тоғыздан кейін — ten.', ru: 'После nine идёт ten.' },
  { code: 'pl-a1-v-05', section: 'vocab', level: 'A1', q: 'I buy bread at the …', o: ['bakery', 'bank', 'library', 'pharmacy'], a: 0, kk: 'Нан — bakery-де.', ru: 'Хлеб покупают в bakery (пекарня).' },
  // A1 grammar
  { code: 'pl-a1-g-01', section: 'grammar', level: 'A1', q: 'She … a teacher.', o: ['am', 'is', 'are', 'be'], a: 1, tags: ['to_be'], kk: 'She/he/it → is.', ru: 'С she/he/it — is.' },
  { code: 'pl-a1-g-02', section: 'grammar', level: 'A1', q: 'I have … apple.', o: ['a', 'an', 'the', '—'], a: 1, tags: ['articles'], kk: 'Дауысты дыбыс алдында — an.', ru: 'Перед гласным звуком — an.' },
  { code: 'pl-a1-g-03', section: 'grammar', level: 'A1', q: 'They … football on Sundays.', o: ['plays', 'playing', 'play', 'is play'], a: 2, tags: ['present_simple'], kk: 'They → play (-s жоқ).', ru: 'С they — play без -s.' },
  { code: 'pl-a1-g-04', section: 'grammar', level: 'A1', q: '… you like tea?', o: ['Does', 'Are', 'Do', 'Is'], a: 2, tags: ['word_order_questions'], kk: 'You сұрағы — Do.', ru: 'Вопрос с you — Do.' },
  { code: 'pl-a1-g-05', section: 'grammar', level: 'A1', q: 'There … two cats in the garden.', o: ['is', 'are', 'be', 'am'], a: 1, tags: ['there_is_are'], kk: 'Көпше — there are.', ru: 'Много предметов — there are.' },
  // A2 vocabulary
  { code: 'pl-a2-v-01', section: 'vocab', level: 'A2', q: 'The train was late, so I … it.', o: ['lost', 'missed', 'left', 'forgot'], a: 1, kk: 'Пойызға үлгермеу — miss.', ru: 'Опоздать на поезд — miss the train.' },
  { code: 'pl-a2-v-02', section: 'vocab', level: 'A2', q: 'Can you … me your pen, please?', o: ['borrow', 'lend', 'take', 'bring'], a: 1, kk: 'Біреуге беру — lend; алу — borrow.', ru: 'Одолжить кому-то — lend; взять у кого-то — borrow.' },
  { code: 'pl-a2-v-03', section: 'vocab', level: 'A2', q: 'I’m … in history, I read about it every day.', o: ['interesting', 'interested', 'interest', 'interests'], a: 1, kk: 'Адам туралы — interested.', ru: 'О человеке — interested.' },
  { code: 'pl-a2-v-04', section: 'vocab', level: 'A2', q: 'He works in a hospital. He is a …', o: ['lawyer', 'nurse', 'pilot', 'farmer'], a: 1, kk: 'Ауруханада — nurse.', ru: 'В больнице работает nurse (медбрат).' },
  { code: 'pl-a2-v-05', section: 'vocab', level: 'A2', q: 'Please … off your phone during the lesson.', o: ['turn', 'put', 'take', 'make'], a: 0, kk: 'Өшіру — turn off.', ru: 'Выключить — turn off.' },
  // A2 grammar
  { code: 'pl-a2-g-01', section: 'grammar', level: 'A2', q: 'Yesterday I … to the cinema.', o: ['go', 'went', 'have gone', 'goes'], a: 1, tags: ['past_simple'], kk: 'Yesterday → Past Simple: went.', ru: 'Yesterday → Past Simple: went.' },
  { code: 'pl-a2-g-02', section: 'grammar', level: 'A2', q: 'Almaty is … than Astana.', o: ['warm', 'warmer', 'warmest', 'more warm'], a: 1, tags: ['comparatives'], kk: 'Салыстыру: warm → warmer.', ru: 'Сравнение: warm → warmer.' },
  { code: 'pl-a2-g-03', section: 'grammar', level: 'A2', q: 'Look! It … .', o: ['rains', 'is raining', 'rain', 'rained'], a: 1, tags: ['present_continuous'], kk: 'Қазір болып жатыр — is raining.', ru: 'Происходит сейчас — is raining.' },
  { code: 'pl-a2-g-04', section: 'grammar', level: 'A2', q: 'I’m going … my grandmother next week.', o: ['visit', 'visiting', 'to visit', 'visited'], a: 2, tags: ['going_to'], kk: 'be going to + етістік.', ru: 'be going to + глагол.' },
  { code: 'pl-a2-g-05', section: 'grammar', level: 'A2', q: 'We don’t have … milk.', o: ['some', 'any', 'many', 'a'], a: 1, tags: ['some_any'], kk: 'Болымсызда — any.', ru: 'В отрицании — any.' },
  // B1 vocabulary
  { code: 'pl-b1-v-01', section: 'vocab', level: 'B1', q: 'She finally … up smoking last year.', o: ['gave', 'took', 'put', 'got'], a: 0, kk: 'Тастау — give up.', ru: 'Бросить привычку — give up.' },
  { code: 'pl-b1-v-02', section: 'vocab', level: 'B1', q: 'The meeting was … because the boss was ill.', o: ['called off', 'called up', 'called in', 'called back'], a: 0, kk: 'Болдырмау — call off.', ru: 'Отменить — call off.' },
  { code: 'pl-b1-v-03', section: 'vocab', level: 'B1', q: 'I can’t … this noise any longer.', o: ['stand', 'bear with', 'hold', 'keep'], a: 0, kk: 'Шыдай алмау — can’t stand.', ru: 'Терпеть не могу — can’t stand.' },
  { code: 'pl-b1-v-04', section: 'vocab', level: 'B1', q: 'He made a good … at the job interview.', o: ['expression', 'impression', 'pressure', 'opinion'], a: 1, kk: 'Әсер қалдыру — make an impression.', ru: 'Произвести впечатление — make an impression.' },
  { code: 'pl-b1-v-05', section: 'vocab', level: 'B1', q: 'Prices have … a lot this year.', o: ['risen', 'raised', 'grown up', 'lifted'], a: 0, kk: 'Өзі көтерілу — rise (risen).', ru: 'Сами выросли — rise (risen); поднять что-то — raise.' },
  // B1 grammar
  { code: 'pl-b1-g-01', section: 'grammar', level: 'B1', q: 'I … in Shymkent since 2019.', o: ['live', 'lived', 'have lived', 'am living'], a: 2, tags: ['present_perfect'], kk: 'Since → Present Perfect.', ru: 'Since → Present Perfect.' },
  { code: 'pl-b1-g-02', section: 'grammar', level: 'B1', q: 'If I … more time, I would learn Spanish.', o: ['have', 'had', 'will have', 'would have'], a: 1, tags: ['conditionals'], kk: 'Екінші шартты сөйлем: If + Past.', ru: 'Второй тип условных: If + Past.' },
  { code: 'pl-b1-g-03', section: 'grammar', level: 'B1', q: 'The museum … in 1930.', o: ['built', 'was built', 'has built', 'is building'], a: 1, tags: ['passive'], kk: 'Ырықсыз етіс: was built.', ru: 'Пассив: was built.' },
  { code: 'pl-b1-g-04', section: 'grammar', level: 'B1', q: 'When I arrived, the film … already started.', o: ['has', 'had', 'was', 'did'], a: 1, tags: ['past_perfect'], kk: 'Өткеннен бұрын — had started.', ru: 'Раньше другого прошлого — had started.' },
  { code: 'pl-b1-g-05', section: 'grammar', level: 'B1', q: 'She asked me where … .', o: ['do I live', 'I lived', 'did I live', 'I do live'], a: 1, tags: ['reported_speech'], kk: 'Жанама сұрақта сөз тәртібі тура.', ru: 'В косвенном вопросе прямой порядок слов.' },
  // B2 vocabulary
  { code: 'pl-b2-v-01', section: 'vocab', level: 'B2', q: 'The factory had to … off fifty workers.', o: ['lay', 'let', 'put', 'take'], a: 0, kk: 'Жұмыстан қысқарту — lay off.', ru: 'Сократить работников — lay off.' },
  { code: 'pl-b2-v-02', section: 'vocab', level: 'B2', q: 'I can’t make … my mind about the job offer.', o: ['out', 'up', 'over', 'for'], a: 1, kk: 'Шешім қабылдау — make up my mind.', ru: 'Решиться — make up my mind.' },
  { code: 'pl-b2-v-03', section: 'vocab', level: 'B2', q: 'He’s very … — he never changes his opinion.', o: ['stubborn', 'flexible', 'sensible', 'sensitive'], a: 0, kk: 'Қырсық — stubborn.', ru: 'Упрямый — stubborn.' },
  { code: 'pl-b2-v-04', section: 'vocab', level: 'B2', q: 'Let’s … the pros and cons before we decide.', o: ['weigh up', 'look up', 'turn up', 'bring up'], a: 0, kk: 'Жақсы-жаманын салыстыру — weigh up.', ru: 'Взвесить — weigh up the pros and cons.' },
  { code: 'pl-b2-v-05', section: 'vocab', level: 'B2', q: 'The film was so … that I fell asleep.', o: ['tedious', 'thrilling', 'gripping', 'moving'], a: 0, kk: 'Іш пыстырарлық — tedious.', ru: 'Скучный, нудный — tedious.' },
  // B2 grammar
  { code: 'pl-b2-g-01', section: 'grammar', level: 'B2', q: 'By next June, I … here for ten years.', o: ['will work', 'will have been working', 'am working', 'have worked'], a: 1, tags: ['future_perfect'], kk: 'By + болашақ уақыт, ұзақтық → will have been working.', ru: 'By + время в будущем и длительность → will have been working.' },
  { code: 'pl-b2-g-02', section: 'grammar', level: 'B2', q: 'Never … such a beautiful sunset.', o: ['I have seen', 'have I seen', 'I saw', 'did I saw'], a: 1, tags: ['inversion'], kk: 'Never сөйлем басында → инверсия: have I seen.', ru: 'Never в начале → обратный порядок: have I seen.' },
  { code: 'pl-b2-g-03', section: 'grammar', level: 'B2', q: 'If I … the bus, I wouldn’t be so late now.', o: ['didn’t miss', 'hadn’t missed', 'haven’t missed', 'wouldn’t miss'], a: 1, tags: ['mixed_conditionals'], kk: 'Өткен себеп + қазіргі нәтиже → If I hadn’t missed.', ru: 'Причина в прошлом, результат сейчас → If I hadn’t missed.' },
  { code: 'pl-b2-g-04', section: 'grammar', level: 'B2', q: 'He is believed … the country last year.', o: ['to leave', 'to have left', 'leaving', 'having left'], a: 1, tags: ['passive_reporting'], kk: 'Өткен оқиға → to have left.', ru: 'О прошлом → to have left.' },
  { code: 'pl-b2-g-05', section: 'grammar', level: 'B2', q: 'It was Erik … found the cheap flights.', o: ['which', 'who', 'what', 'whom'], a: 1, tags: ['cleft_sentences'], kk: 'It was + адам + who.', ru: 'It was + человек + who.' },
  // C1 vocabulary
  { code: 'pl-c1-v-01', section: 'vocab', level: 'C1', q: 'The plot is a bit … — I couldn’t believe any of it.', o: ['far-fetched', 'far-reaching', 'well-off', 'long-standing'], a: 0, kk: 'Нанымсыз — far-fetched.', ru: 'Неправдоподобный — far-fetched.' },
  { code: 'pl-c1-v-02', section: 'vocab', level: 'C1', q: 'We had a … argument, but we cleared the air afterwards.', o: ['heated', 'warm', 'hot-headed', 'boiling'], a: 0, kk: 'Қызу дау — a heated argument.', ru: 'Жаркий спор — a heated argument.' },
  { code: 'pl-c1-v-03', section: 'vocab', level: 'C1', q: 'I’d take that story with a … of salt.', o: ['pinch', 'handful', 'cup', 'slice'], a: 0, kk: 'Күмәнмен қарау — take it with a pinch of salt.', ru: 'Относиться скептически — take it with a pinch of salt.' },
  { code: 'pl-c1-v-04', section: 'vocab', level: 'C1', q: 'The research is still in its …, so the results aren’t reliable yet.', o: ['infancy', 'childhood', 'youth', 'birth'], a: 0, kk: 'Бастапқы кезеңде — in its infancy.', ru: 'На самой ранней стадии — in its infancy.' },
  { code: 'pl-c1-v-05', section: 'vocab', level: 'C1', q: 'Mass tourism can have a … effect on small villages.', o: ['detrimental', 'detriment', 'damaged', 'harming'], a: 0, kk: 'Зиянды әсер — a detrimental effect.', ru: 'Пагубное влияние — a detrimental effect.' },
  // C1 grammar
  { code: 'pl-c1-g-01', section: 'grammar', level: 'C1', q: '… I known about the traffic, I would have left earlier.', o: ['Had', 'If', 'Should', 'Were'], a: 0, tags: ['inversion_conditionals'], kk: 'If жоқ инверсия: Had I known = If I had known.', ru: 'Без if: Had I known = If I had known.' },
  { code: 'pl-c1-g-02', section: 'grammar', level: 'C1', q: 'We arrived at nine, by … time the talk had finished.', o: ['which', 'that', 'what', 'whose'], a: 0, tags: ['relative_clauses'], kk: 'Алдыңғы ойға сілтеме — by which time.', ru: 'Ссылка на предыдущее — by which time.' },
  { code: 'pl-c1-g-03', section: 'grammar', level: 'C1', q: 'Strange … it may seem, I prefer trains to planes.', o: ['as', 'like', 'that', 'so'], a: 0, tags: ['fronting'], kk: 'Сын есім + as + subject — Strange as it may seem.', ru: 'Прилагательное + as + подлежащее — Strange as it may seem.' },
  { code: 'pl-c1-g-04', section: 'grammar', level: 'C1', q: '… what to say, I just laughed.', o: ['Not knowing', 'Don’t knowing', 'Not knew', 'Not to know'], a: 0, tags: ['participle_clauses'], kk: 'Болымсыз есімше — Not knowing.', ru: 'Отрицательный причастный оборот — Not knowing.' },
  { code: 'pl-c1-g-05', section: 'grammar', level: 'C1', q: 'The story appears to … made up.', o: ['have been', 'be being', 'had been', 'been'], a: 0, tags: ['passive_reporting'], kk: 'Өткен + ырықсыз → to have been made up.', ru: 'Прошлое + пассив → to have been made up.' },
];
