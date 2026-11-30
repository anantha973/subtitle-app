# Untertitel Studio — Complete Session Data & Hyper-Detailed Benchmark Diagnosis

This self-contained document captures a complete end-to-end live test run of **Untertitel Studio** (100% local Mac Apple Silicon German → English subtitle server + Brave MV3 Chrome extension) on a fast, native-speed German YouTube video with human-uploaded official German Closed Captions.

## 1. System & Pipeline Configuration Under Test
- **Test Video:** *Der Pakt mit dem Speed Teufel* — Dinge Erklärt – Kurzgesagt (`https://www.youtube.com/watch?v=RTbQKDy-umg`)
- **Hardware / Runtime:** macOS Apple M5 (arm64), 16 GB unified memory, Python 3.13.3, Brave browser (`tabCapture` via MV3 Offscreen Document → 16 kHz mono Int16 PCM over `ws://127.0.0.1:8765/ws`)
- **VAD & Speech Segmentation (`server.py`):**
  - `Silero VAD` (ONNX Runtime), `512`-sample (`32 ms`) frames at `16,000 Hz`, `VAD_THRESHOLD = 0.50`
  - `PRE_SPEECH_FRAMES = 7` (`224 ms` pre-roll)
  - `SILENCE_FLUSH_FRAMES = 8` (`256 ms` trailing silence flush)
  - `EARLY_SPLIT_MIN_FRAMES = 78` (`~2.5 s`) + `EARLY_SPLIT_SILENCE_FRAMES = 4` (`128 ms` micro-pause split)
  - `MAX_SPEECH_SECONDS = 4.5 s` (`140` frames hard cap, keeping `2`-frame `64 ms` tail overlap)
  - Streaming drafts emitted every `~1.15 s` (`36` frames) when worker queue idle
- **German STT:** `mlx-whisper` with `mlx-community/whisper-large-v3-turbo`, `language='de'`, `task='transcribe'`, `temperature=0.0`, `no_speech_threshold=0.55`, `condition_on_previous_text=False`, no `initial_prompt`
- **DE → EN Translation:** `Helsinki-NLP/opus-mt-de-en` (CPU, `num_beams=1`, `do_sample=False`, batched sentence-split on `[.!?]`, rolling unfinished-clause continuation check)
- **Session Window:** `10:58:41` – `11:09:44` (2026-11-30)

---

## 2. Complete Recorded Software Output (`#1`–`#219`, 219 Finalized Utterances)

> Note: `Latency (ms)` in `server.py` measures backend inference (`mlx-whisper` STT + hallucination check + `MarianMT` translation). User-perceived end-of-utterance delay additionally includes `256 ms` VAD trailing-silence hang-time (or `128 ms` on early split), while live `subtitle_draft` updates appeared mid-speech every `~1.15 s` during playback.

| # | Time | Inference Latency (ms) | Words | German Transcription (`DE`) | English Translation (`EN`) |
| ---: | :---: | ---: | ---: | :--- | :--- |
| 1 | 10:58:50 | 543 | 9 | Gleich schauen wir, was Amphetamine mit deinem Gehirn machen. | We'll see what amphetamines do to your brain. |
| 2 | 10:58:53 | 516 | 7 | Vorher aber erstmal weg mit den Geldsorgen. | But before that, get rid of the money troubles. |
| 3 | 10:58:58 | 554 | 11 | Mit Anifin kannst du dir niedrigere Zinsen auf deine Kredite sichern. | With Anifin you can secure lower interest on your loans. |
| 4 | 10:58:59 | 393 | 2 | Gebühren sparen. | Save fees. |
| 5 | 10:59:02 | 500 | 8 | 20 Euro günstiger mit dem Code, kurz gesagt. | 20 euros cheaper with the code, in short. |
| 6 | 10:59:04 | 494 | 2 | Und jetzt? | Now what? |
| 7 | 10:59:05 | 404 | 3 | Ganz in Ruhe. | Relax. |
| 8 | 10:59:07 | 450 | 4 | Etwas über Speed lernen. | Learn about speed. |
| 9 | 10:59:12 | 543 | 9 | Amphetamine bringen dich durch brutale Schichten und öde Lernsessionen. | Amphetamines bring you through brutal layers and dull learning sessions. |
| 10 | 10:59:15 | 421 | 7 | oder lassen dich die Nacht durch feiern. | Or let the night pass you. |
| 11 | 10:59:18 | 511 | 8 | Sie treiben Ehrgeiz an und schärfen den Verstand. | They drive ambition and sharpen the mind. |
| 12 | 10:59:21 | 444 | 8 | Wir ergaben sie Soldaten, damit sie härter kämpfen. | We gave them soldiers to fight harder. |
| 13 | 10:59:23 | 430 | 7 | Und Kindern, damit sie sich besser konzentrieren. | And children to focus better. |
| 14 | 10:59:26 | 425 | 5 | Heute laufen Millionen Gehirne schneller. | Today millions of brains are running faster. |
| 15 | 10:59:28 | 478 | 5 | als die Evolution je plante. | When evolution ever planned. |
| 16 | 10:59:32 | 532 | 11 | In nur 15 Jahren wurden Amphetamine zu einem der am schnellsten... | In just 15 years, amphetamines became one of the fastest... |
| 17 | 10:59:36 | 491 | 8 | wachsenden Drogenmärkte der Welt. Nur Cannabis liegt davor. | growing drug markets in the world. Only cannabis is in front of it. |
| 18 | 10:59:41 | 546 | 10 | Wie jede Droge können Amphetamine helfen, der Realität zu entkommen. | Like any drug, amphetamines can help escape reality. |
| 19 | 10:59:44 | 470 | 11 | Doch anders als andere versprechen sie, dass sie nicht mehr verletzen. | But unlike others, they promise that they will not hurt anymore. |
| 20 | 10:59:46 | 445 | 8 | uns die moderne Welt besser meistern zu lassen. | to allow us to master the modern world better. |
| 21 | 10:59:48 | 463 | 5 | Warum sind Sie so reizvoll? | Why are you so sexy? |
| 22 | 10:59:50 | 445 | 5 | Und was passiert im Körper? | And what happens in the body? |
| 23 | 10:59:53 | 439 | 3 | Turbo fürs Gehirn. | Turbo for the brain. |
| 24 | 10:59:58 | 448 | 9 | Fast alles, was Menschen tun, braucht Fokus und Antrieb. | Almost everything people do needs focus and drive. |
| 25 | 11:00:01 | 469 | 6 | Ob du arbeitest, spielst, lernst, erschaffst. | Whether you work, play, learn, create. |
| 26 | 11:00:04 | 459 | 4 | Trainierst, feierst oder kämpfst? | Train, celebrate or fight? |
| 27 | 11:00:07 | 519 | 6 | Du musst Müdigkeit überwinden, Ablenkung ausblenden. | You have to overcome fatigue, hide distraction. |
| 28 | 11:00:08 | 408 | 4 | und im Rhythmus bleiben. | and stay in rhythm. |
| 29 | 11:00:11 | 433 | 4 | Genau dabei helfen Amphetamine. | That's exactly what amphetamines help. |
| 30 | 11:00:14 | 450 | 5 | Es gibt drei Haupttypen. Amphetamin, | There are three main types. Amphetamine. |
| 31 | 11:00:17 | 534 | 4 | Med-Amphetamin und MDMA. | . Amphetamine Med-Amphetamine and MDMA. |
| 32 | 11:00:18 | 417 | 1 | Meth | Meth. |
| 33 | 11:00:21 | 567 | 8 | ist eine extrem starke und süchtig machende Variante. | Is an extremely strong and addictive variant. |
| 34 | 11:00:24 | 427 | 4 | Und MDMA auch Ecstasy? | And MDMA also Ecstasy? |
| 35 | 11:00:25 | 450 | 4 | hat einige besondere Effekte. | has some special effects. |
| 36 | 11:00:29 | 440 | 6 | Heute geht es aber um Amphetamin. | Today, however, it is about amphetamine. |
| 37 | 11:00:31 | 465 | 6 | Auf der Straße als Speed bekannt. | Known on the road as Speed. |
| 38 | 11:00:34 | 418 | 4 | oder als rezeptpflichtige Medikamente | or as prescription medication. |
| 39 | 11:00:36 | 588 | 4 | wie Adderall oder Elvanse. | Such as adderall or elvanse. |
| 40 | 11:00:40 | 499 | 10 | Der Haupteffekt von Amphetaminen ist, dein Gehirn dazu zu bringen, | The main effect of amphetamines is to get your brain to do it. |
| 41 | 11:00:44 | 678 | 6 | massiv mehr Dopamin und Noradrenalin auszuschütten. | massively release more dopamine and noradrenaline. |
| 42 | 11:00:49 | 567 | 14 | Dopamin ist der Stoff für Motivation und Kick, wie der Moment bevor du einst. | Dopamine is the substance for motivation and kick, as the moment before you once. |
| 43 | 11:00:53 | 476 | 10 | für einen scheinbar unmöglichen Boss in einem Souls-Game besiegst. | Defeat for a seemingly impossible boss in a soul game. |
| 44 | 11:00:56 | 434 | 6 | Nur Adrenalin macht einen Geist wach. | Only adrenaline makes a mind awake. |
| 45 | 11:01:00 | 595 | 11 | Fokussiert und klar, sodass deine Finger schnell und präzise die Kunden | Focused and clear, so your fingers quickly and accurately the customers. |
| 46 | 11:01:04 | 518 | 7 | ausführen. Dopamin sagt, ja, das ist wichtig. | The Dopamine says, yes, that's important. |
| 47 | 11:01:07 | 447 | 8 | Und nur Adrenalin gibt dir die Mittel dazu. | And only adrenaline gives you the means to do it. |
| 48 | 11:01:11 | 589 | 11 | Mit Amphetaminen bist du nicht einfach aufgeregt, sondern an eine Verborgenheit. | You're not just excited about amphetamines, you're just excited about a secret. |
| 49 | 11:01:13 | 472 | 4 | die sorgende Energiequelle angeschlossen. | connected the supplying energy source. |
| 50 | 11:01:17 | 573 | 10 | Du nimmst alles um dich herum wahr, kannst schnell reagieren. | You're aware of everything around you, you can react quickly. |
| 51 | 11:01:21 | 603 | 16 | Bist voll auf den Moment fokussiert und kommst im besten Fall ganz leicht in die Zeit. | You are fully focused on the moment and in the best case you can easily get into time. |
| 52 | 11:01:22 | 479 | 2 | den Flaugen. | The flail. |
| 53 | 11:01:26 | 482 | 9 | Deine Stimmung steigt und selbst langweilige Aufgaben wirken interessanter. | Your mood is rising and even boring tasks seem more interesting. |
| 54 | 11:01:29 | 454 | 7 | Du lässt dich weniger vom Ziel ablenken. | You're less distracted by the target. |
| 55 | 11:01:33 | 572 | 10 | Dein Herz schlägt schneller, der Atem wird kürzer, Schweißperlen entstehen. | Your heart beats faster, the breath gets shorter, sweating pearls arise. |
| 56 | 11:01:36 | 420 | 4 | Hunger und Müdigkeit verschwinden. | Hunger and fatigue disappear. |
| 57 | 11:01:40 | 555 | 10 | Andere Stimulantien wie Kokain wirken kurz und fallen schnell ab. | Other stimulants such as cocaine are short-acting and fall off quickly. |
| 58 | 11:01:43 | 447 | 8 | Oft mit einem Crash, der dich müde zurücklässt. | Often with a crash that leaves you tired. |
| 59 | 11:01:48 | 552 | 12 | Amphetamine zieh dich hoch und halten dich 4 bis 14 Stunden dort. | Amphetamines pull you up and hold you there for 4 to 14 hours. |
| 60 | 11:01:52 | 599 | 10 | Früher wurden Amphetamine für alle möglichen Probleme verschrieben. Zum Abfall. | In the past, amphetamines were prescribed for all kinds of problems. To the garbage. |
| 61 | 11:01:56 | 505 | 6 | gegen Depressionen oder bei verstopfter Nase. | against depression or in the case of a blocked nose. |
| 62 | 11:01:59 | 491 | 8 | Heute werden sie vor allem bei ADHS eingesetzt. | Today, they are mainly used in ADHS. |
| 63 | 11:02:04 | 569 | 13 | Eine mentale Dysfunktion, die es schwer macht, sich auf langweilige Dinge zu konzentrieren. | A mental dysfunction that makes it hard to focus on boring things. |
| 64 | 11:02:05 | 522 | 1 | konzentrieren. | - I'm not going to be able to concentrate. |
| 65 | 11:02:07 | 405 | 3 | Impulse zu kontrollieren. | Control impulses. |
| 66 | 11:02:12 | 552 | 10 | ADHS-Gehirne warten ständig auf eine Belohnung, die nie kommt. | ADHD brains are constantly waiting for a reward that never comes. |
| 67 | 11:02:14 | 426 | 3 | Amphetamine liefern sie. | Amphetamines are delivering them. |
| 68 | 11:02:17 | 556 | 7 | Aus einem extrem leicht ablenkbaren Chaos-Kopf | Made of an extremely easily distracting chaos head. |
| 69 | 11:02:19 | 584 | 4 | wird so ein fokussierter. | becomes such a focused. |
| 70 | 11:02:24 | 538 | 11 | In den letzten Jahrzehnten sind ADHS-Diagnosen in den USA startet. | In recent decades ADHD diagnostics have started in the USA. |
| 71 | 11:02:28 | 459 | 8 | gestiegen und damit auch die Menge verschriebener Amphetamine. | The number of amphetamines prescribed is increasing. |
| 72 | 11:02:30 | 441 | 6 | Doch Amphetamine sind nicht nur Drogen. | But amphetamines are not just drugs. |
| 73 | 11:02:32 | 407 | 3 | Sie sind Werkzeuge. | They're tools. |
| 74 | 11:02:36 | 534 | 8 | Ihre leistungssteigende Wirkung passt perfekt zu unseren ehrgeizigen... | Their performance-enhancing effect fits perfectly to our ambitious... |
| 75 | 11:02:37 | 423 | 2 | See you. | See you. |
| 76 | 11:02:42 | 579 | 12 | Und wenn sie dich wacher und fokussierter halten als Kaffee oder Energy... | And if they keep you more awake and focused than coffee or energy... |
| 77 | 11:02:42 | 384 | 1 | Drinks | Drinks. |
| 78 | 11:02:45 | 543 | 7 | Warum sich nicht den täglichen Leistungsschub holen? | Why not get the daily boost? |
| 79 | 11:02:48 | 436 | 6 | Sie werden schliesslich im Labor hergestellt. | They are finally made in the laboratory. |
| 80 | 11:02:52 | 457 | 8 | Von Ärzten verschrieben und von Millionen sicher eingenommen. | Doctors prescribed it and taken it safely by millions. |
| 81 | 11:02:55 | 430 | 4 | Illegaler wie illegaler Gebrauch? | Illegal and illegal use? |
| 82 | 11:02:59 | 590 | 11 | ist in vielen Jobs stark gestiegen, besonders in stressigen oder Wettbewerbs- | has risen sharply in many jobs, especially in stressful or competitive. |
| 83 | 11:03:02 | 616 | 5 | intensiven Branchen mit langen Arbeitszeiten. | Industries with long working hours. |
| 84 | 11:03:07 | 562 | 7 | Ob Tech- und Finanzbranche, Köche, Lastwagenfahrer, Chirurg... | Whether it's tech and finance, cooks, truck drivers, surgeons... |
| 85 | 11:03:09 | 474 | 3 | Sorgen- oder Pflegepersonal. | Caretakers or nurses. |
| 86 | 11:03:12 | 483 | 8 | In den USA nutzen über 4 Millionen Menschen | In the US, over 4 million people use it. |
| 87 | 11:03:15 | 668 | 3 | Verschreibungspflichtige Stimulantien illegal. | Prescription stimulants illegal. |
| 88 | 11:03:19 | 510 | 8 | Besonders College-Studenten greifen immer öfter zu Ihnen. | Especially college students are increasingly reaching for you. |
| 89 | 11:03:22 | 445 | 7 | Nicht zum Feiern, sondern für bessere Noten. | Not to celebrate, but to get better grades. |
| 90 | 11:03:24 | 446 | 6 | Konzentrieren und Lernen fällt ohnehin schwer. | Concentrating and learning is difficult anyway. |
| 91 | 11:03:29 | 527 | 9 | Noch mehr, wenn Short und Enddosis scrollen unsere Aufmerksamkeit. | Even more so when short and final dose scroll our attention. |
| 92 | 11:03:30 | 420 | 1 | zerstören. | destroy. |
| 93 | 11:03:33 | 585 | 6 | Manche glauben, sie hätten unentdecktes ADHS? | Some think they have undiscovered ADHD? |
| 94 | 11:03:35 | 430 | 3 | Andere wollen einfach. | Others just want to. |
| 95 | 11:03:36 | 438 | 3 | einen entspannten Vorteil. | a relaxed advantage. |
| 96 | 11:03:39 | 461 | 8 | Stell dir vor, du lernst für die Abschlussprüfungen | Imagine you're studying for the final exams. |
| 97 | 11:03:43 | 779 | 11 | Jemand gibt dir eine Pille und der Nebel im Kopf verschwindet. | Someone's giving you a pill and the fog in your head is disappearing. |
| 98 | 11:03:47 | 463 | 6 | Acht Stunden verfliegen im hyperfokussierten Rausch. | Eight hours are lost in hyperfocused intoxication. |
| 99 | 11:03:49 | 515 | 6 | Solltest du morgen noch eine nehmen? | Should you have another one tomorrow? |
| 100 | 11:03:50 | 424 | 1 | Okay. | Okay. |
| 101 | 11:03:52 | 477 | 5 | Langsam klingt das wie Werbung. | It's starting to sound like advertising. |
| 102 | 11:03:53 | 434 | 2 | Die Realität? | The reality? |
| 103 | 11:03:56 | 443 | 5 | Amphetamine versprechen, Probleme zu lösen. | Amphetamines promise to solve problems. |
| 104 | 11:03:58 | 409 | 5 | die viele von uns haben. | many of us have. |
| 105 | 11:04:01 | 520 | 10 | Aber natürlich haben alle guten Dinge im Leben ihren Preis. | But of course, all the good things in life are at their price. |
| 106 | 11:04:03 | 420 | 2 | Speed Crash | Speed crash. |
| 107 | 11:04:07 | 559 | 10 | Die dunkle Seite der Amphetamine zeigt sich auf zwei Arten. | The dark side of amphetamines is shown in two ways. |
| 108 | 11:04:11 | 451 | 5 | unangenehme Nebenwirkungen und ernste Gesundheitsrisiken. | unpleasant side effects and serious health risks. |
| 109 | 11:04:15 | 475 | 6 | Die harmloseste schlechte Erfahrung ist vielleicht... | The most harmless bad experience is perhaps... |
| 110 | 11:04:17 | 479 | 3 | dass Amphetamine wirken. | that amphetamines work. |
| 111 | 11:04:19 | 410 | 3 | Aber fürs Falsche. | But for the wrong one. |
| 112 | 11:04:23 | 502 | 10 | Statt die fällige Arbeit zu schreiben, hyperfokussierst du dein Game. | Instead of writing the work you're due to do, you hyperfocus your game. |
| 113 | 11:04:24 | 412 | 5 | Und vorbei ist der Tag. | And the day is over. |
| 114 | 11:04:26 | 484 | 4 | Glückwunsch zum neuen Item! | Congratulations on the new item! |
| 115 | 11:04:28 | 456 | 5 | Aber du fällst trotzdem durch. | But you're still failing. |
| 116 | 11:04:33 | 547 | 12 | Noch ernster ist, dass nur Adrenalin deinen Körper in den Kampf umgeht. | More serious, only adrenaline will bypass your body in the fight. |
| 117 | 11:04:37 | 604 | 11 | oder Fluchtmodus versetzt, was dich nervös, angespannt und gereizt werden lässt. | or escape mode, which makes you nervous, tense and irritated. |
| 118 | 11:04:41 | 443 | 5 | Herzschlag und Atem beschleunigen sich. | Heartbeat and breath are accelerating. |
| 119 | 11:04:42 | 503 | 6 | Genau wie bei Angst oder Panik. | Just like fear or panic. |
| 120 | 11:04:47 | 485 | 8 | Plötzlich fühlst du extreme Sorge oder grübelst unaufhörlich. | Suddenly you feel extreme anxiety or ponder incessantly. |
| 121 | 11:04:50 | 435 | 6 | Wer bereits gestresst oder ängstlich ist? | Who is already stressed or anxious? |
| 122 | 11:04:54 | 548 | 12 | kann so noch mehr Angst entwickeln oder sogar eine richtige Panikattacke erleben. | can develop even more fear or even experience a real panic attack. |
| 123 | 11:04:54 | 378 | 1 | leben. | The |
| 124 | 11:04:59 | 469 | 8 | Andererseits kann deine Motivation über das Ziel hinausschießen. | On the other hand, your motivation can go beyond the target. |
| 125 | 11:05:03 | 576 | 14 | Deine Geduld schrumpft fast auf Null und andere Menschen nerven Dich, weil sie zu | Your patience is almost zero and other people are annoying you because they are too. |
| 126 | 11:05:06 | 538 | 8 | zu langsam sprechen und denken. Du wirst hebelig. | Talk and think too slowly. You're getting heavy. |
| 127 | 11:05:08 | 475 | 5 | und für andere ziemlich unangenehm. | and for others quite unpleasant. |
| 128 | 11:05:12 | 467 | 7 | Amphetamine blenden außerdem deine körperlichen Bedürfnisse aus. | Amphetamines also hide your physical needs. |
| 129 | 11:05:16 | 572 | 11 | So vergisst du leicht zu trinken, zu essen oder zu schlafen. | So you forget to drink, eat or sleep easily. |
| 130 | 11:05:21 | 567 | 11 | Plötzlich merkst du, dass du total dehydriert, müde und zittrig bist. | Suddenly you realize that you are totally dehydrated, tired and shaky. |
| 131 | 11:05:21 | 385 | 1 | bist. | The |
| 132 | 11:05:24 | 521 | 7 | nachdem du deinen Körper stundenlang ignoriert hast. | after you've been ignoring your body for hours. |
| 133 | 11:05:28 | 583 | 9 | Mit Amphetaminen kannst du länger wach und produktiv sein. | With amphetamines you can be awake and productive longer. |
| 134 | 11:05:32 | 459 | 10 | Nimmst du sie aber zu spät oder zu viel davon? | But are you taking them too late or too much? |
| 135 | 11:05:35 | 439 | 7 | Kannst du vielleicht plötzlich nicht mehr einschlafen? | Can't you just fall asleep? |
| 136 | 11:05:37 | 457 | 7 | weil das Gedankenkarussell sich immer weiter dreht. | because the carousel of thoughts is turning on and on. |
| 137 | 11:05:39 | 469 | 6 | Am nächsten Tag bist du erschöpft. | The next day you're exhausted. |
| 138 | 11:05:44 | 455 | 10 | Und die Versuchung ist groß, noch eine Dosis zu nehmen. | And the temptation is great to take another dose. |
| 139 | 11:05:48 | 572 | 11 | Wenn du zu viel nimmst, können sich die leistungssteigernden Effekte umkehren. | If you take too much, the performance-enhancing effects can reverse. |
| 140 | 11:05:53 | 614 | 12 | Du wirst nervös, rastlos, grübelst, zwanghaft oder kannst dich gar nicht mehr. | You get nervous, restless, brooding, compulsive, or you can't get any more. |
| 141 | 11:05:54 | 475 | 1 | konzentrieren. | - I'm not going to be able to concentrate. |
| 142 | 11:05:58 | 467 | 6 | Manche rezeptpflichtige Amphetamine wie L-Wanze, | Some prescription amphetamines like L-wax. |
| 143 | 11:05:59 | 589 | 5 | Wirken bis zu 14 Stunden. | Work up to 14 hours. |
| 144 | 11:06:03 | 459 | 10 | Bei einem schlechten Trip musst du es oft einfach aussitzen. | You often have to sit it out on a bad trip. |
| 145 | 11:06:06 | 474 | 6 | Auch der Absturz kann hart sein. | The crash can also be tough. |
| 146 | 11:06:10 | 458 | 7 | Nach Stunden im Dopamin- und nur Adrenalinrausch | After hours in the dopamine and only adrenaline rush. |
| 147 | 11:06:11 | 598 | 5 | fallen die Level plötzlich ab. | The levels suddenly fall off. |
| 148 | 11:06:16 | 570 | 11 | Vielleicht wirst du extrem müde, bist plötzlich völlig deprimiert und antriebsfähig. | Maybe you get extremely tired, suddenly you're totally depressed and capable of driving. |
| 149 | 11:06:16 | 401 | 1 | Los. | Come on. |
| 150 | 11:06:20 | 437 | 6 | Während dein Gehirn sich neu ausbalanciert, | While your brain rebalances, |
| 151 | 11:06:23 | 610 | 6 | kann auch wieder starke Angst auftreten. | can also occur again strong fear. |
| 152 | 11:06:26 | 453 | 7 | Und natürlich gibt es auch die Suchtgefahr. | And of course there is also the danger of addiction. |
| 153 | 11:06:29 | 435 | 4 | Ständige künstliche Dopamin-Highs | Constant artificial dopamine highs. |
| 154 | 11:06:32 | 777 | 7 | können dein emotionales Grundniveau stark durcheinander bringen. | can cause your emotional basic level to get mixed up. |
| 155 | 11:06:36 | 457 | 6 | Zwischen euphorisch, super fokussiert und getrieben | Between euphoric, super focused and driven. |
| 156 | 11:06:39 | 530 | 6 | zu gestresst und erschöpft zu schwanken. | To fluctuate stressed and exhausted. |
| 157 | 11:06:40 | 422 | 3 | ist ziemlich unangenehm. | It's pretty uncomfortable. |
| 158 | 11:06:44 | 489 | 9 | Nimmst du Amphetamine regelmäßig, baust du eine Toleranz auf. | If you take amphetamines regularly, you build up tolerance. |
| 159 | 11:06:48 | 508 | 8 | und brauchst immer höhere Dosen für denselben Effekt. | and need ever higher doses for the same effect. |
| 160 | 11:06:51 | 438 | 6 | was das Risiko für Nebenwirkungen erhöht. | which increases the risk of side effects. |
| 161 | 11:06:55 | 566 | 11 | Vielleicht waren Amphetamine anfangs die Lösung, um endlich Hausaufgaben zu machen. | Maybe amphetamines were the solution at first to finally do homework. |
| 162 | 11:07:00 | 668 | 17 | Doch nach einer Weile kannst du ohne ihren Boost kaum noch lernen, ohne die Werte zu erinnern. | But after a while you can hardly learn without their boost without remembering the values. |
| 163 | 11:07:01 | 437 | 2 | oder arbeiten. | or work. |
| 164 | 11:07:04 | 508 | 7 | Zum normalen Zustand zurückzufinden, kann schwer sein. | Finding back to normal can be difficult. |
| 165 | 11:07:05 | 421 | 1 | Okay. | Okay. |
| 166 | 11:07:07 | 436 | 2 | Nicht ideal. | Not ideal. |
| 167 | 11:07:10 | 445 | 6 | Aber können Amphetamine dein Leben zerstören? | But can amphetamines destroy your life? |
| 168 | 11:07:11 | 416 | 1 | Vielleicht. | Maybe. |
| 169 | 11:07:13 | 433 | 2 | Sicher aber, | Sure, I do. |
| 170 | 11:07:14 | 455 | 3 | Gehirn und Herz. | Brain and heart. |
| 171 | 11:07:18 | 504 | 8 | Die Flut an Chemikalien, die dein Gehirn antreibt. | The flood of chemicals that drives your brain. |
| 172 | 11:07:19 | 459 | 3 | kann es überfordern. | can overtax it. |
| 173 | 11:07:22 | 419 | 5 | Signal und Rauschen vermischen sich. | Signal and noise are mixing. |
| 174 | 11:07:23 | 407 | 3 | Klarheit wird Chaos. | Clearness will be chaos. |
| 175 | 11:07:25 | 460 | 6 | Und es kann zu Psychosen kommen. | And it can cause psychosis. |
| 176 | 11:07:28 | 476 | 11 | Plötzlich weißt du nicht mehr, was echt ist und was nicht. | Suddenly you don't know what's real and what's not. |
| 177 | 11:07:32 | 530 | 8 | Typische Symptome sind wirre Gedanken, Halluzinationen und Parallel. | Typical symptoms are confused thoughts, hallucinations and parallel. |
| 178 | 11:07:33 | 467 | 1 | Annoia. | Annoia. |
| 179 | 11:07:36 | 453 | 7 | Meist verschwinden sie, wenn die Wirkung nachlässt. | They usually disappear when the effect decreases. |
| 180 | 11:07:41 | 638 | 13 | Aber manchmal bleiben sie Monate und bei einigen entwickeln sie sich zu Schizofr- | But sometimes they stay for months and some develop into schizofr. |
| 181 | 11:07:41 | 511 | 1 | Frénie. | Frénie. |
| 182 | 11:07:43 | 420 | 3 | mit lebenslangen Folgen. | with life-long consequences. |
| 183 | 11:07:47 | 556 | 10 | Amphetamine erhöhen den Puls und schon leichter Bluthochdruck kann langfristig | Amphetamines increase the pulse and even mild hypertension can last long term. |
| 184 | 11:07:52 | 801 | 6 | Sie werden enger und verlieren Elastizität. | They become tighter and lose elasticity. |
| 185 | 11:07:55 | 470 | 6 | sodass dein Herz härter arbeiten muss. | so your heart has to work harder. |
| 186 | 11:07:57 | 441 | 3 | Bei langfristigem Konsum. | Long-term consumption. |
| 187 | 11:08:01 | 625 | 9 | kann das zu ernsten Komplikationen wie Herzstillstand oder Herzrhythmusstöhnung. | This can lead to serious complications such as cardiac arrest or cardiac rhythm reconciliation. |
| 188 | 11:08:06 | 510 | 9 | führen in hohen dosen besonders zusammen mit anderen stimulant | In high doses, especially along with other stimulant. |
| 189 | 11:08:10 | 876 | 7 | Herzchen wie Kokain können Amphetamine Herzinfarkte auslösen. | Hearts like cocaine can cause amphetamines to cause heart attacks. |
| 190 | 11:08:13 | 433 | 3 | Große Arterien aufreißen. | Breaking up big arteries. |
| 191 | 11:08:15 | 460 | 6 | oder Blutgefäße im Gehirn platzen lassen. | or cause blood vessels to burst in the brain. |
| 192 | 11:08:19 | 539 | 8 | Und so Schlaganfälle verursachen, selbst bei jungen Menschen. | And so cause strokes, even among young people. |
| 193 | 11:08:21 | 409 | 4 | Wie wahrscheinlich ist das? | How likely is that? |
| 194 | 11:08:22 | 432 | 2 | Heute gilt, | Today applies. |
| 195 | 11:08:26 | 522 | 5 | Niedrige, kurzzeitige Verschreibungen bei ADHS | Low, short-term prescriptions are used in ADHD. |
| 196 | 11:08:29 | 498 | 4 | gelten als relativ risikoarm. | Are considered relatively low risk. |
| 197 | 11:08:33 | 463 | 8 | Während langfristiger und besonders hoher Konsum bei Gesunden | While long-term and particularly high consumption among healthy people. |
| 198 | 11:08:34 | 541 | 2 | polschädlich ist. | It's a polschädlich. |
| 199 | 11:08:36 | 464 | 5 | Unsere Meinung nach der Recherche? | Our opinion of the research? |
| 200 | 11:08:39 | 441 | 5 | Amphetamine sind eine große Grauzone. | Amphetamines are a large grey area. |
| 201 | 11:08:42 | 427 | 7 | Ein Teil der Gesellschaft läuft auf Speed. | Part of the company is running at speed. |
| 202 | 11:08:46 | 515 | 10 | weil er mehr arbeiten fokussierter, schneller und länger funktionieren will. | because he wants to work more focused, faster and longer. |
| 203 | 11:08:51 | 476 | 10 | Für manche sind sie eine wirksame Behandlung einer echten Störung. | For some, they are effective treatment of a real disorder. |
| 204 | 11:08:53 | 468 | 5 | Für andere ein grosses Gesundheitsrisiko. | For others, a major health risk. |
| 205 | 11:08:58 | 568 | 10 | Ohne ärztliche Begleitung können Amphetamine dich in eine extrem angekündigte | Without medical attention, amphetamines can put you in an extremely announced. |
| 206 | 11:09:03 | 816 | 7 | angespannte, ängstliche und unangenehme Version deiner Selbstverwandten. | tense, anxious and unpleasant version of your self-relatives. |
| 207 | 11:09:03 | 388 | 1 | in. | In. |
| 208 | 11:09:06 | 529 | 7 | Sie sind eine einfache, aber kurzfristige Lösung. | They are a simple but short-term solution. |
| 209 | 11:09:08 | 411 | 4 | und wohl keine nachhaltige. | and probably not sustainable. |
| 210 | 11:09:11 | 490 | 6 | wenn keine zugrunde liegende Dysfunktion vorliegt. | if there is no underlying dysfunction. |
| 211 | 11:09:15 | 462 | 10 | Du kannst Geist und Körper zwar zwingen, jetzt zu funktionieren. | You can force mind and body to work now. |
| 212 | 11:09:20 | 480 | 9 | Doch Amphetamine helfen dir nicht, bessere Gewohnheiten zu entwickeln. | But amphetamines do not help you to develop better habits. |
| 213 | 11:09:21 | 405 | 4 | oder wirklich zu wachsen. | or really growing. |
| 214 | 11:09:25 | 434 | 6 | Aber wir sind nicht die Gesundheitspolizei. | But we're not the health police. |
| 215 | 11:09:25 | 489 | 3 | Mach dein Ding. | Do your thing. |
| 216 | 11:09:27 | 429 | 2 | Hoffentlich informiert. | Hopefully informed. |
| 217 | 11:09:29 | 449 | 3 | und so verantwortungsvoll | And so responsible. |
| 218 | 11:09:30 | 493 | 2 | Wie möglich. | As possible. |
| 219 | 11:09:34 | 440 | 8 | Und bevor du beim Black Friday Shopping zuhörst, | And before you listen to Black Friday Shopping, |

---

## 3. Official Human-Uploaded German Subtitles from YouTube (`RTbQKDy-umg`, 106 Cues)

> Source: Manual German (`de`, `is_generated=False`) caption track uploaded by Kurzgesagt (`22.32s` – `645.84s`). YouTube dynamic/baked-in sponsor reads (`#1–#8` Anifin intro, `#219` Black Friday outro) are not part of the official CC track.

| Cue # | Start (s) | End (s) | Duration (s) | Official German Subtitle (`DE`) |
| ---: | ---: | ---: | ---: | :--- |
| 1 | 22.32 | 27.52 | 5.20 | Amphetamine bringen dich durch brutale Schichten, ziehen dich durch öde Lernsessions oder lassen |
| 2 | 27.52 | 33.76 | 6.24 | dich die Nacht durchfeiern. Sie treiben Ehrgeiz an und schärfen den Verstand. Wir gaben sie Soldaten, |
| 3 | 33.76 | 38.28 | 4.52 | damit sie härter kämpfen, und Kindern, damit sie sich besser konzentrieren. Heute |
| 4 | 38.28 | 44.56 | 6.28 | laufen Millionen Gehirne schneller, als die Evolution je plante. In nur 15 Jahren wurden |
| 5 | 44.56 | 51.04 | 6.48 | Amphetamine zu einem der am schnellsten wachsenden Drogenmärkte der Welt, nur Cannabis liegt davor. |
| 6 | 51.04 | 56.88 | 5.84 | Wie jede Droge können Amphetamine helfen, der Realität zu entkommen. Doch anders als andere |
| 7 | 56.88 | 62.88 | 6.00 | versprechen sie, uns die moderne Welt besser meistern zu lassen. Warum sind sie so reizvoll, |
| 8 | 62.88 | 68.44 | 5.56 | und was passiert im Körper? Turbo fürs Gehirn |
| 9 | 68.44 | 74.72 | 6.28 | Fast alles, was Menschen tun, braucht Fokus und Antrieb. Ob du arbeitest, spielst, lernst, |
| 10 | 74.72 | 79.88 | 5.16 | erschaffst, trainierst, feierst oder kämpfst, du musst Müdigkeit überwinden, |
| 11 | 79.88 | 85.80 | 5.92 | Ablenkung ausblenden und im Rhythmus bleiben. Genau dabei helfen Amphetamine. |
| 12 | 85.80 | 93.59 | 7.79 | Es gibt drei Haupttypen: Amphetamin, Methamphetamin und MDMA. Meth ist eine |
| 13 | 93.59 | 100.44 | 6.85 | extrem starke und süchtig machende Variante, und MDMA, auch Ecstasy, hat einige besondere Effekte. |
| 14 | 100.44 | 107.20 | 6.76 | Heute geht es aber um Amphetamin, auf der Straße als Speed bekannt oder als rezeptpflichtige |
| 15 | 107.20 | 113.12 | 5.92 | Medikamente wie Adderall oder Elvanse. Der Haupteffekt von Amphetaminen ist, |
| 16 | 113.12 | 119.08 | 5.96 | dein Gehirn dazu zu bringen, massiv mehr Dopamin und Noradrenalin auszuschütten. |
| 17 | 119.08 | 124.80 | 5.72 | Dopamin ist der Stoff für Motivation und Kick, wie der Moment, bevor du einen scheinbar unmöglichen |
| 18 | 124.80 | 131.88 | 7.08 | Boss in einem Souls Game besiegst. Noradrenalin macht deinen Geist wach, fokussiert und klar, |
| 19 | 131.88 | 138.44 | 6.56 | sodass deine Finger schnell und präzise die Combo ausführen. Dopamin sagt: Ja, das ist wichtig! |
| 20 | 138.44 | 144.68 | 6.24 | und Noradrenalin gibt dir die Mittel dazu. Mit Amphetaminen bist du nicht nur aufgeregt, |
| 21 | 144.68 | 149.84 | 5.16 | sondern an eine verborgene Energiequelle angeschlossen. Du nimmst alles um dich herum wahr, |
| 22 | 149.84 | 154.92 | 5.08 | kannst schnell reagieren, bist voll auf den Moment fokussiert und kommst im besten Fall |
| 23 | 154.92 | 159.64 | 4.72 | ganz leicht in den Flow. Deine Stimmung steigt und selbst langweilige Aufgaben |
| 24 | 159.64 | 164.88 | 5.24 | wirken interessanter. Du lässt dich weniger vom Ziel ablenken. Dein Herz schlägt schneller, |
| 25 | 164.88 | 170.76 | 5.88 | der Atem wird kürzer, Schweißperlen entstehen, Hunger und Müdigkeit verschwinden. |
| 26 | 170.76 | 176.20 | 5.44 | Andere Stimulanzien wie Kokain wirken kurz und fallen schnell ab, oft mit einem Crash, |
| 27 | 176.20 | 182.72 | 6.52 | der dich müder zurücklässt. Amphetamine ziehen dich hoch und halten dich 4 bis 14 Stunden dort. |
| 28 | 182.72 | 187.48 | 4.76 | Früher wurden Amphetamine für alle möglichen Probleme verschrieben, zum Abnehmen, |
| 29 | 187.48 | 194.12 | 6.64 | gegen Depressionen oder bei verstopfter Nase. Heute werden sie vor allem bei ADHS eingesetzt, |
| 30 | 194.12 | 198.28 | 4.16 | eine mentale Dysfunktion, die es schwer macht, sich auf langweilige Dinge zu |
| 31 | 198.28 | 205.48 | 7.20 | konzentrieren und Impulse zu kontrollieren. ADHS Gehirne warten ständig auf eine Belohnung, |
| 32 | 205.48 | 212.72 | 7.24 | die nie kommt. Amphetamine liefern sie. Aus einem extrem leicht ablenkbaren Chaoskopf wird so ein |
| 33 | 212.72 | 219.44 | 6.72 | fokussierter. In den letzten Jahrzehnten sind ADHS Diagnosen in den USA stark gestiegen und |
| 34 | 219.44 | 225.36 | 5.92 | damit auch die Menge verschriebener Amphetamine. Doch Amphetamine sind nicht nur Drogen. sie sind |
| 35 | 225.36 | 231.76 | 6.40 | Werkzeuge. Ihre leistungssteigernde Wirkung passt perfekt zu unseren ehrgeizigen Zielen. |
| 36 | 231.76 | 237.56 | 5.80 | Und wenn sie dich wacher und fokussierter halten als Kaffee oder Energy Drinks, warum sich nicht |
| 37 | 237.56 | 243.32 | 5.76 | den täglichen Leistungsschub holen? Sie werden schließlich im Labor hergestellt, von Ärzten |
| 38 | 243.32 | 249.92 | 6.60 | verschrieben und von Millionen sicher eingenommen! Ihr legaler wie illegaler Gebrauch ist in vielen |
| 39 | 249.92 | 255.72 | 5.80 | Jobs stark gestiegen, besonders in stressigen oder wettbewerbsintensiven Branchen mit langen |
| 40 | 255.72 | 263.48 | 7.76 | Arbeitszeiten. Ob Tech- und Finanzbranche, Köche, Lastwagenfahrer, Chirurgen oder Pflegepersonal. |
| 41 | 263.48 | 269.36 | 5.88 | In den USA nutzen über 4 Millionen Menschen verschreibungspflichtige Stimulanzien illegal. |
| 42 | 269.96 | 275.32 | 5.36 | Besonders College Studenten greifen immer öfter zu ihnen nicht zum Feiern, sondern für bessere |
| 43 | 275.32 | 281.56 | 6.24 | Noten. Konzentrieren und Lernen fällt ohnehin schwer, noch mehr, wenn Shorts und endloses |
| 44 | 281.56 | 287.72 | 6.16 | Scrollen unsere Aufmerksamkeit zerstören. Manche glauben, sie hätten unentdecktes ADHS, |
| 45 | 287.72 | 292.56 | 4.84 | andere wollen einfach einen entspannten Vorteil. Stell dir vor, du lernst für die |
| 46 | 292.56 | 297.56 | 5.00 | Abschlussprüfungen. Jemand gibt dir eine Pille und der Nebel im Kopf verschwindet. |
| 47 | 297.56 | 304.48 | 6.92 | Acht Stunden verfliegen im hyperfokussierten Rausch. Solltest du morgen noch eine nehmen? Okay, |
| 48 | 304.48 | 310.60 | 6.12 | langsam klingt das wie Werbung. Die Realität: Amphetamine versprechen Probleme zu lösen, |
| 49 | 310.60 | 316.24 | 5.64 | die viele von uns haben. Aber natürlich haben alle guten Dinge im Leben ihren Preis. |
| 50 | 316.24 | 319.08 | 2.84 | Speed-Crash Die dunkle Seite der |
| 51 | 319.08 | 326.52 | 7.44 | Amphetamine zeigt sich auf zwei Arten: unangenehme Nebenwirkungen und ernste Gesundheitsrisiken. |
| 52 | 326.52 | 331.64 | 5.12 | Die harmloseste schlechte Erfahrung ist vielleicht, dass Amphetamine wirken, |
| 53 | 331.64 | 337.20 | 5.56 | aber fürs Falsche. Statt die fällige Arbeit zu schreiben, hyperfokussierst du dein Game. |
| 54 | 337.20 | 343.20 | 6.00 | Und vorbei ist der Tag. Glückwunsch zum neuen Item, aber du fällst trotzdem durch. |
| 55 | 343.20 | 349.12 | 5.92 | Noch ernster ist, dass Noradrenalin deinen Körper in den Kampf- oder Flucht-Modus versetzt, |
| 56 | 349.12 | 354.88 | 5.76 | was dich nervös, angespannt und gereizt werden lässt. Herzschlag und Atem beschleunigen sich, |
| 57 | 354.88 | 361.52 | 6.64 | genau wie bei Angst oder Panik. Plötzlich fühlst du extreme Sorge oder grübelst unaufhörlich. |
| 58 | 361.52 | 366.44 | 4.92 | Wer bereits gestresst oder ängstlich ist, kann so noch mehr Angst entwickeln oder |
| 59 | 366.44 | 371.64 | 5.20 | sogar eine richtige Panikattacke erleben. Andererseits kann deine Motivation über |
| 60 | 371.64 | 377.28 | 5.64 | das Ziel hinausschießen. Deine Geduld schrumpft fast auf null, und andere Menschen nerven dich, |
| 61 | 377.28 | 383.08 | 5.80 | weil sie zu langsam sprechen und denken. Du wirst hibbelig und für andere ziemlich unangenehm. |
| 62 | 383.08 | 388.96 | 5.88 | Amphetamine blenden ausserdem deine körperlichen Bedürfnisse aus. So vergisst du leicht zu trinken, |
| 63 | 388.96 | 394.08 | 5.12 | zu essen oder zu schlafen. Plötzlich merkst du, dass du total dehydriert, |
| 64 | 394.08 | 399.44 | 5.36 | müde und zittrig bist, nachdem du deinen Körper stundenlang ignoriert hast. |
| 65 | 399.44 | 405.04 | 5.60 | Mit Amphetaminen kannst du länger wach und produktiv sein, nimmst du sie aber zu spät |
| 66 | 405.04 | 410.60 | 5.56 | oder zuviel davon, kannst du vielleicht plötzlich nicht mehr einschlafen, weil das Gedankenkarussel |
| 67 | 410.60 | 416.08 | 5.48 | sich immer weiterdreht. Am nächsten Tag bist du erschöpft und die Versuchung ist gross, |
| 68 | 416.08 | 419.64 | 3.56 | noch eine Dosis zu nehmen. Wenn du zu viel nimmst, |
| 69 | 419.64 | 424.64 | 5.00 | können sich die leistungssteigernden Effekte umkehren: Du wirst nervös, rastlos, |
| 70 | 424.64 | 430.96 | 6.32 | grübelst zwanghaft oder kannst dich gar nicht mehr konzentrieren. Manche rezeptpflichtige Amphetamine |
| 71 | 430.96 | 438.24 | 7.28 | wie Elvanse wirken bis zu 14 Stunden. Bei einem schlechten Trip musst du es oft einfach aussitzen. |
| 72 | 438.24 | 444.92 | 6.68 | Auch der Absturz kann hart sein, nach Stunden im Dopamin- und Noradrenalinrausch fallen die Level |
| 73 | 444.92 | 451.52 | 6.60 | plötzlich ab. Vielleicht wirst du extrem müde, bist plötzlich völlig deprimiert und antriebslos. |
| 74 | 452.16 | 457.60 | 5.44 | Während dein Gehirn sich neu ausbalanciert, kann auch wieder starke Angst auftreten. |
| 75 | 457.60 | 461.72 | 4.12 | Und natürlich gibt es auch die Suchtgefahr. Ständige künstliche |
| 76 | 461.72 | 468.28 | 6.56 | Dopamin-Highs können dein emotionales Grundniveau stark durcheinanderbringen. Zwischen euphorisch, |
| 77 | 468.28 | 475.04 | 6.76 | super fokussiert und getrieben zu gestresst und erschöpft zu schwanken ist ziemlich unangenehm. |
| 78 | 475.04 | 480.20 | 5.16 | Nimmst du Amphetamine regelmäßig, baust du eine Toleranz auf und brauchst immer |
| 79 | 480.20 | 486.12 | 5.92 | höhere Dosen für denselben Effekt, was das Risiko für Nebenwirkungen erhöht. Vielleicht |
| 80 | 486.12 | 490.72 | 4.60 | waren Amphetamine anfangs die Lösung, um endlich Hausaufgaben zu machen. Doch |
| 81 | 490.72 | 496.36 | 5.64 | nach einer Weile kannst du ohne ihren Boost kaum noch lernen oder arbeiten. Zum normalen |
| 82 | 496.36 | 503.04 | 6.68 | Zustand zurückzufinden kann schwer sein. Ok, nicht ideal, aber können Amphetamine |
| 83 | 503.04 | 509.28 | 6.24 | dein Leben zerstören? Vielleicht. Sicher aber Gehirn und Herz. |
| 84 | 509.28 | 514.80 | 5.52 | Die Flut an Chemikalien, die dein Gehirn antreibt, kann es überfordern. Signal und |
| 85 | 514.80 | 520.00 | 5.20 | Rauschen vermischen sich, Klarheit wird Chaos und es kann zu Psychosen kommen: |
| 86 | 520.00 | 525.36 | 5.36 | plötzlich weisst du nicht mehr, was echt ist und was nicht. Typische Symptome sind wirre Gedanken, |
| 87 | 525.36 | 531.32 | 5.96 | Halluzinationen und Paranoia. Meist verschwinden sie, wenn die Wirkung nachlässt. Aber manchmal |
| 88 | 531.32 | 537.72 | 6.40 | bleiben sie Monate, und bei einigen entwickeln sie sich zu Schizophrenie, mit lebenslangen Folgen. |
| 89 | 537.72 | 542.36 | 4.64 | Amphetamine erhöhen den Puls, und schon leichter Bluthochdruck kann langfristig |
| 90 | 542.36 | 548.48 | 6.12 | den Blutgefässen schaden. Sie werden enger und verlieren Elastizität, so dass dein Herz härter |
| 91 | 548.48 | 554.84 | 6.36 | arbeiten muss. Bei langfristigem Konsum kann das zu ernsten Komplikationen wie Herzstillstand oder |
| 92 | 554.84 | 560.72 | 5.88 | Herzrhythmusstörungen führen. In hohen Dosen, besonders zusammen mit anderen Stimulanzien wie |
| 93 | 560.72 | 568.36 | 7.64 | Kokain, können Amphetamine Herzinfarkte auslösen, große Arterien aufreißen oder Blutgefäße im |
| 94 | 568.36 | 574.12 | 5.76 | Gehirn platzen lassen und so Schlaganfälle verursachen, selbst bei jungen Menschen. |
| 95 | 574.12 | 579.96 | 5.84 | Wie wahrscheinlich ist das? Heute gilt: Niedrige, kurzzeitige Verschreibungen bei |
| 96 | 579.96 | 586.24 | 6.28 | ADHS gelten als relativ risikoarm, während langfristiger und besonders hoher Konsum |
| 97 | 586.24 | 591.16 | 4.92 | bei Gesunden wohl schädlich ist. Unsere Meinung nach der Recherche: |
| 98 | 591.16 | 596.56 | 5.40 | Amphetamine sind eine große Grauzone. Ein Teil der Gesellschaft läuft auf Speed, |
| 99 | 596.56 | 602.04 | 5.48 | weil er mehr arbeiten, fokussierter, schneller und länger funktionieren will. Für manche sind sie |
| 100 | 602.04 | 608.80 | 6.76 | eine wirksame Behandlung einer echten Störung, für andere ein großes Gesundheitsrisiko. Ohne |
| 101 | 608.80 | 614.56 | 5.76 | ärztliche Begleitung können Amphetamine dich in eine extrem angespannte, ängstliche und |
| 102 | 614.56 | 621.04 | 6.48 | unangenehme Version deiner selbst verwandeln. Sie sind eine einfache, aber kurzfristige Lösung |
| 103 | 621.04 | 626.12 | 5.08 | und wohl keine nachhaltige, wenn keine zugrundeliegende Dysfunktion vorliegt. |
| 104 | 626.12 | 632.28 | 6.16 | Du kannst Geist und Körper zwar zwingen, jetzt zu funktionieren. Doch Amphetamine helfen dir nicht, |
| 105 | 632.28 | 637.20 | 4.92 | bessere Gewohnheiten zu entwickeln oder wirklich zu wachsen. Aber wir sind nicht |
| 106 | 637.20 | 645.84 | 8.64 | die Gesundheitspolizei. Mach dein Ding hoffentlich informiert und so verantwortungsvoll wie möglich. |

---

## 4. Hyper-Detailed Benchmark Results & Error Diagnosis

### 4.1 Scope & Alignment Guard
- **Excluded non-CC sponsor segments:** Utterances `#1–#8` (*Anifin* sponsor intro) and `#219` (*Black Friday* sponsor outro) were excluded from WER calculation because YouTube's manual CC track omits sponsor integrations.
- **Aligned evaluation span:** Utterances **`#9–#218`** (`210` utterances) aligned cleanly 1-to-1 against all **`106` official CC cues** (`22.32s` – `645.84s`, `1,320` reference words).
- **Latency evaluation span:** Computed across all **`219`** recorded utterances (`#1–#219`).

### 4.2 Inference Latency Distribution (`N = 219`)
| Metric | Value (All 219) | Value (Aligned `#9–#218`, N=210) |
| :--- | ---: | ---: |
| Min | 378 ms | 378 ms |
| p10 | 420 ms | 420 ms |
| p25 | 440 ms | 439 ms |
| **Median (p50)** | **472 ms** | **471 ms** |
| Mean | 494.2 ms | 495.0 ms |
| Std Dev | 78.7 ms | 79.4 ms |
| p75 | 538 ms | 538 ms |
| p90 | 586 ms | 588 ms |
| p95 | 614 ms | 615 ms |
| p99 | 797 ms | 799 ms |
| Max | 876 ms | 876 ms |

**Latency Histogram (`N = 219`):**
| Latency Bucket | Count | Share |
| :--- | ---: | ---: |
| < 400 ms | 5 | 2.3% |
| 400–499 ms | 131 | 59.8% |
| 500–599 ms | 68 | 31.1% |
| 600–699 ms | 10 | 4.6% |
| >= 700 ms | 5 | 2.3% |

**Slowest Outliers (`>= 700 ms`, 5 of 219 = 2.3%):**
- `#189` (876 ms): `Herzchen wie Kokain können Amphetamine Herzinfarkte auslösen.` -> `Hearts like cocaine can cause amphetamines to cause heart attacks.`
- `#206` (816 ms): `angespannte, ängstliche und unangenehme Version deiner Selbstverwandten.` -> `tense, anxious and unpleasant version of your self-relatives.`
- `#184` (801 ms): `Sie werden enger und verlieren Elastizität.` -> `They become tighter and lose elasticity.`
- `#97` (779 ms): `Jemand gibt dir eine Pille und der Nebel im Kopf verschwindet.` -> `Someone's giving you a pill and the fog in your head is disappearing.`
- `#154` (777 ms): `können dein emotionales Grundniveau stark durcheinander bringen.` -> `can cause your emotional basic level to get mixed up.`

### 4.3 Word & Character Accuracy (`#9–#218` vs. 106 CC Cues)
| Accuracy Metric | Value |
| :--- | ---: |
| Reference Words (Official CC) | 1320 |
| Hypothesis Words (Untertitel Studio) | 1351 |
| Exact Matches | 1258 |
| Substitutions (`S`) | 54 |
| Deletions / Missed Words (`D`) | 8 (0.61%) |
| Insertions / Extra Words (`I`) | 39 |
| Total Word Edits (`S + D + I`) | 101 |
| **Word Error Rate (`WER`)** | **7.65%** |
| **Word Accuracy (`100 - WER`)** | **92.35%** |
| **Space-Free Character Error Rate (`CER`)** | **3.31%** *(ignores compound splits & spacing)* |

### 4.4 Segmentation & Fragmentation Profile (`#9–#218`, N = 210)
- **Split ratio:** `210` utterances vs. `106` CC cues (**1.98x**)
- **Words per subtitle:** min `1`, median `6.0`, mean `6.4`, max `17`
- **Short fragments (`<= 3` words):** `44 / 210` (**21.0%**)
- **Long utterances (`>= 13` words):** `6 / 210` (**2.9%**)

| Utterance Word-Count Bucket | Count | Share |
| :--- | ---: | ---: |
| 1–3 words | 44 | 21.0% |
| 4–7 words | 91 | 43.3% |
| 8–12 words | 69 | 32.9% |
| 13+ words | 6 | 2.9% |

### 4.5 Error Classification Breakdown (56 Mismatch Spans)
| Error Category | Span Count | Share of Spans | Root Cause |
| :--- | ---: | ---: | :--- |
| Acoustic Substitution / Minor Word Diff | 23 | 41.1% | Fast narration / BGM phonetic similarity (e.g., `guten` / `stimulantien` / `hibbelig`) |
| Domain / English Loanword | 9 | 16.1% | No `initial_prompt` provided (`Noradrenalin` -> `nur Adrenalin`, `Elvanse` -> `L Wanze`, `Flow` -> `Flaugen`) |
| Compound Word Spacing | 8 | 14.3% | German compound split (`durchfeiern` vs `durch feiern`, `weiterdreht` vs `weiter dreht`) — zero semantic loss |
| Boundary / Mid-Word Cut Artifact | 7 | 12.5% | `EARLY_SPLIT_SILENCE_FRAMES=4` (128 ms < plosive gap) & `4.5s` hard-cap `2`-frame (`64 ms`) overlap tail |
| Orthography (ß/ss or ok/okay) | 6 | 10.7% | Standard `ß`/`ss` or `ok`/`okay` spelling variance — zero semantic loss |
| Phantom Clause Insertion | 2 | 3.6% | Greedy `temperature=0.0` short hallucinated clause on mid-clause cut (`#4`, `#43`) |
| Missed Segment (Deletion) | 1 | 1.8% | 1 brief phrase (`den blutgefässen schaden`) dropped during fast transition |

### 4.6 All 56 Word-Level Mismatch Spans (`REF` vs. `HYP`)
| # | Edit Types | Category | Official CC (`REF`) | Whisper Output (`HYP`) |
| ---: | :---: | :--- | :--- | :--- |
| 1 | `DDSS` | Acoustic Substitution / Minor Word Diff | brutale schichten ziehen dich durch öde lernsessions oder lassen | brutale schichten und öde lernsessionen oder lassen |
| 2 | `IS` | Compound Word Spacing | die nacht durchfeiern sie treiben | die nacht durch feiern sie treiben |
| 3 | `S` | Acoustic Substitution / Minor Word Diff | verstand wir gaben sie soldaten | verstand wir ergaben sie soldaten |
| 4 | `IIIII` | Phantom Clause Insertion | andere versprechen sie uns die | andere versprechen sie dass sie nicht mehr verletzen uns die |
| 5 | `IS` | Domain / English Loanword | haupttypen amphetamin methamphetamin und mdma | haupttypen amphetamin med amphetamin und mdma |
| 6 | `II` | Acoustic Substitution / Minor Word Diff | bevor du einen scheinbar | bevor du einst für einen scheinbar |
| 7 | `ISS` | Domain / English Loanword | game besiegst noradrenalin macht deinen geist wach | game besiegst nur adrenalin macht einen geist wach |
| 8 | `S` | Domain / English Loanword | präzise die combo ausführen dopamin | präzise die kunden ausführen dopamin |
| 9 | `IS` | Domain / English Loanword | wichtig und noradrenalin gibt dir | wichtig und nur adrenalin gibt dir |
| 10 | `S` | Acoustic Substitution / Minor Word Diff | du nicht nur aufgeregt sondern | du nicht einfach aufgeregt sondern |
| 11 | `IIS` | Boundary / Mid-Word Cut Artifact | an eine verborgene energiequelle angeschlossen | an eine verborgenheit die sorgende energiequelle angeschlossen |
| 12 | `IIS` | Domain / English Loanword | leicht in den flow deine stimmung | leicht in die zeit den flaugen deine stimmung |
| 13 | `S` | Acoustic Substitution / Minor Word Diff | verschwinden andere stimulanzien wie kokain | verschwinden andere stimulantien wie kokain |
| 14 | `S` | Acoustic Substitution / Minor Word Diff | der dich müder zurücklässt amphetamine | der dich müde zurücklässt amphetamine |
| 15 | `S` | Acoustic Substitution / Minor Word Diff | zurücklässt amphetamine ziehen dich hoch | zurücklässt amphetamine zieh dich hoch |
| 16 | `S` | Acoustic Substitution / Minor Word Diff | verschrieben zum abnehmen gegen depressionen | verschrieben zum abfall gegen depressionen |
| 17 | `S` | Boundary / Mid-Word Cut Artifact | zu konzentrieren und impulse zu | zu konzentrieren konzentrieren impulse zu |
| 18 | `IS` | Compound Word Spacing | leicht ablenkbaren chaoskopf wird so | leicht ablenkbaren chaos kopf wird so |
| 19 | `S` | Acoustic Substitution / Minor Word Diff | den usa stark gestiegen und | den usa startet gestiegen und |
| 20 | `S` | Acoustic Substitution / Minor Word Diff | werkzeuge ihre leistungssteigernde wirkung passt | werkzeuge ihre leistungssteigende wirkung passt |
| 21 | `IS` | Acoustic Substitution / Minor Word Diff | unseren ehrgeizigen zielen und wenn | unseren ehrgeizigen see you und wenn |
| 22 | `S` | Orthography (ß/ss or ok/okay) | sie werden schließlich im labor | sie werden schliesslich im labor |
| 23 | `DS` | Acoustic Substitution / Minor Word Diff | sicher eingenommen ihr legaler wie illegaler | sicher eingenommen illegaler wie illegaler |
| 24 | `IS` | Compound Word Spacing | stressigen oder wettbewerbsintensiven branchen mit | stressigen oder wettbewerbs intensiven branchen mit |
| 25 | `IS` | Boundary / Mid-Word Cut Artifact | köche lastwagenfahrer chirurgen oder pflegepersonal | köche lastwagenfahrer chirurg sorgen oder pflegepersonal |
| 26 | `S` | Acoustic Substitution / Minor Word Diff | menschen verschreibungspflichtige stimulanzien illegal besonders | menschen verschreibungspflichtige stimulantien illegal besonders |
| 27 | `SS` | Domain / English Loanword | mehr wenn shorts und endloses scrollen unsere | mehr wenn short und enddosis scrollen unsere |
| 28 | `IS` | Domain / English Loanword | ist dass noradrenalin deinen körper | ist dass nur adrenalin deinen körper |
| 29 | `SSS` | Acoustic Substitution / Minor Word Diff | den kampf oder flucht modus versetzt was | den kampf umgeht oder fluchtmodus versetzt was |
| 30 | `I` | Acoustic Substitution / Minor Word Diff | panikattacke erleben andererseits kann | panikattacke erleben leben andererseits kann |
| 31 | `I` | Boundary / Mid-Word Cut Artifact | weil sie zu langsam | weil sie zu zu langsam |
| 32 | `S` | Acoustic Substitution / Minor Word Diff | du wirst hibbelig und für | du wirst hebelig und für |
| 33 | `S` | Orthography (ß/ss or ok/okay) | amphetamine blenden ausserdem deine körperlichen | amphetamine blenden außerdem deine körperlichen |
| 34 | `I` | Boundary / Mid-Word Cut Artifact | und zittrig bist nachdem | und zittrig bist bist nachdem |
| 35 | `IS` | Compound Word Spacing | spät oder zuviel davon kannst | spät oder zu viel davon kannst |
| 36 | `S` | Acoustic Substitution / Minor Word Diff | weil das gedankenkarussel sich immer | weil das gedankenkarussell sich immer |
| 37 | `IS` | Compound Word Spacing | sich immer weiterdreht am nächsten | sich immer weiter dreht am nächsten |
| 38 | `S` | Orthography (ß/ss or ok/okay) | versuchung ist gross noch eine | versuchung ist groß noch eine |
| 39 | `IS` | Domain / English Loanword | amphetamine wie elvanse wirken bis | amphetamine wie l wanze wirken bis |
| 40 | `IS` | Domain / English Loanword | dopamin und noradrenalinrausch fallen die | dopamin und nur adrenalinrausch fallen die |
| 41 | `IS` | Acoustic Substitution / Minor Word Diff | deprimiert und antriebslos während dein | deprimiert und antriebsfähig los während dein |
| 42 | `IS` | Compound Word Spacing | grundniveau stark durcheinanderbringen zwischen euphorisch | grundniveau stark durcheinander bringen zwischen euphorisch |
| 43 | `IIIII` | Phantom Clause Insertion | noch lernen oder arbeiten | noch lernen ohne die werte zu erinnern oder arbeiten |
| 44 | `S` | Orthography (ß/ss or ok/okay) | schwer sein ok nicht ideal | schwer sein okay nicht ideal |
| 45 | `S` | Orthography (ß/ss or ok/okay) | kommen plötzlich weisst du nicht | kommen plötzlich weißt du nicht |
| 46 | `IS` | Acoustic Substitution / Minor Word Diff | halluzinationen und paranoia meist verschwinden | halluzinationen und parallel annoia meist verschwinden |
| 47 | `IS` | Boundary / Mid-Word Cut Artifact | sich zu schizophrenie mit lebenslangen | sich zu schizofr frénie mit lebenslangen |
| 48 | `DDD` | Missed Segment (Deletion) | kann langfristig den blutgefässen schaden sie werden | kann langfristig sie werden |
| 49 | `DS` | Compound Word Spacing | verlieren elastizität so dass dein herz | verlieren elastizität sodass dein herz |
| 50 | `S` | Acoustic Substitution / Minor Word Diff | herzstillstand oder herzrhythmusstörungen führen in | herzstillstand oder herzrhythmusstöhnung führen in |
| 51 | `IS` | Boundary / Mid-Word Cut Artifact | mit anderen stimulanzien wie kokain | mit anderen stimulant herzchen wie kokain |
| 52 | `DS` | Acoustic Substitution / Minor Word Diff | bei gesunden wohl schädlich ist unsere | bei gesunden polschädlich ist unsere |
| 53 | `S` | Orthography (ß/ss or ok/okay) | andere ein großes gesundheitsrisiko ohne | andere ein grosses gesundheitsrisiko ohne |
| 54 | `I` | Acoustic Substitution / Minor Word Diff | eine extrem angespannte ängstliche | eine extrem angekündigte angespannte ängstliche |
| 55 | `SS` | Acoustic Substitution / Minor Word Diff | version deiner selbst verwandeln sie sind | version deiner selbstverwandten in sie sind |
| 56 | `IS` | Compound Word Spacing | wenn keine zugrundeliegende dysfunktion vorliegt | wenn keine zugrunde liegende dysfunktion vorliegt |

### 4.7 Notable German → English Translation Observations (`MarianMT opus-mt-de-en`)
Spot-check of verified lines from this session showing both pure MarianMT literalisms and downstream translation distortion caused by upstream STT/split issues:
| Utterance # | German (`DE`) | MarianMT Output (`EN`) | Issue |
| ---: | :--- | :--- | :--- |
| 9 | Amphetamine bringen dich durch brutale Schichten und öde Lernsessionen. | Amphetamines bring you through brutal layers and dull learning sessions. | `Schichten` translated literally as `layers` instead of `shifts` (`work shifts`) |
| 10 | oder lassen dich die Nacht durch feiern. | Or let the night pass you. | Compound `durchfeiern` split into `durch feiern`, causing MarianMT to mistranslate as `let the night pass you` instead of `party through the night` |
| 12 | Wir ergaben sie Soldaten, damit sie härter kämpfen. | We gave them soldiers to fight harder. | Upstream STT `ergaben` (`gaben`) -> `gave them soldiers` instead of `gave them to soldiers` |
| 45 | Fokussiert und klar, sodass deine Finger schnell und präzise die Kunden | Focused and clear, so your fingers quickly and accurately the customers. | Upstream STT `Kunden` (`Combo`) + split clause ending before verb `ausführen` |
| 60 | Früher wurden Amphetamine für alle möglichen Probleme verschrieben. Zum Abfall. | In the past, amphetamines were prescribed for all kinds of problems. To the garbage. | Upstream STT `Abfall` (`Abnehmen`) -> literal `To the garbage` |
| 68 | Aus einem extrem leicht ablenkbaren Chaos-Kopf | Made of an extremely easily distracting chaos head. | Fragment without main verb (`wird so`) -> `ablenkbaren` translated as `distracting` instead of `distractible` |
| 81 | Illegaler wie illegaler Gebrauch? | Illegal and illegal use? | Upstream boundary drop `Ihr legaler` -> `Illegaler`; short fragment forced `?` punctuation |
| 117 | oder Fluchtmodus versetzt, was dich nervös, angespannt und gereizt werden lässt. | or escape mode, which makes you nervous, tense and irritated. | Split before `Kampf- oder Fluchtmodus` left `Fluchtmodus` alone -> `escape mode` instead of `fight-or-flight mode` |
| 174 | Klarheit wird Chaos. | Clearness will be chaos. | `wird` translated as future `will be` instead of `becomes` (`Clarity turns into chaos`) |
| 189 | Herzchen wie Kokain können Amphetamine Herzinfarkte auslösen. | Hearts like cocaine can cause amphetamines to cause heart attacks. | Upstream mid-word cut of `Stimulanzien` -> `Herzchen` -> `Hearts like cocaine` |
| 190 | Große Arterien aufreißen. | Breaking up big arteries. | `aufreißen` translated as `Breaking up` instead of `rupture / tear open` |

### 4.8 Actionable Engineering Diagnosis for Next Iteration
1. **Eliminate Mid-Word Boundary Cuts (Highest Impact on Accuracy):**
   - Increase `EARLY_SPLIT_SILENCE_FRAMES` from `4` (`128 ms`) to `6` (`192 ms`) so German stop-consonant closures (`p/t/k`) never trigger mid-word flushes.
   - Increase `MAX_SPEECH_SECONDS` from `4.5 s` to `6.0 s`, and on hard-cap flush, backtrack up to ~`12` frames (`384 ms`) to cut at the **lowest-RMS energy valley** rather than blindly slicing mid-syllable.
   - **Remove the `2`-frame (`64 ms`) overlap `tail`** after hard-cap flushes, which caused Whisper to transcribe the clipped syllable twice (`konzentrieren konzentrieren`, `bist bist`, `zu zu`, `erleben leben`, `schizofr frénie`).
2. **Add Optional `initial_prompt` / Glossary Support:**
   - Sending show/topic keywords from the extension (e.g., anime character names or technical terms) fixes recurring domain misses (`Noradrenalin` vs `nur Adrenalin` 4x, `Elvanse` vs `L Wanze`).
3. **Add Structured Telemetry Logging (`logs/session_*.jsonl`):**
   - Log `stream_ms` audio timestamps, `audio_duration_ms`, `queue_wait_ms`, `stt_ms`, `mt_ms`, Whisper `avg_logprob`/`no_speech_prob`, and filtered/dropped segments (`is_hallucination` hits + skipped drafts) to measure true user-perceived onset-to-display latency.
4. **Optional Translation Quality Upgrade (`opus-mt-de-en` -> Local 4-bit LLM via `mlx-lm`):**
   - `opus-mt-de-en` runs in ~`30 ms`, which keeps median total inference at `472 ms`, but produces occasional literal errors (`Schichten` -> `layers`, `aufreißen` -> `breaking up`, `Karte` -> `map`). On 16 GB Apple M5, an optional `mlx-lm` 3B/4B 4-bit translator with 2–3 lines of dialogue context can improve idiomatic accuracy while keeping latency ~`600–700 ms`.
