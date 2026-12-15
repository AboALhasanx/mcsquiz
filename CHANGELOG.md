# Changelog

All notable changes to the MCSQuiz portal. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
versioning: [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.16.2] — 2026-12-15

### Changed
- fix: preserve source-question answer meaning and centralize owner QA reports


## [1.16.1] — 2026-12-15

### Changed
- fix(vs): secure room RPCs and harden match recovery


### Fixed
- fix(vs): preserve locked answers across live reloads, verify outcomes with the server, retry transient round/finish failures, and add wrong-answer practice without competitive rewards
- security(vs): deploy room-capability RPCs and revoke direct room-table access; validate migration with PostgreSQL regression coverage

## [1.16.0] — 2026-12-14

### Changed
- feat(vs): VS 2.0 — challenge lengths slider, two-column legend cards, shared pause/forfeit/reconnect flow, count-aware weekly rewards, authoritative live rooms and hardening tests


## [1.15.1] — 2026-12-14

### Changed
- fix: reject invalid VS room codes so a non-existent room never opens an arena


## [1.15.0] — 2026-12-14

### Changed
- feat: VS challenges revamp — responsive 3-column arena, 30s rounds with 70/30 scoring, subject-or-chapter scope, weekly league contribution (max 4 performance + 1 win, 5/day, 75 cap), post-match review with save


## [1.14.0] — 2026-12-14

### Changed
- feat: explanation language preference (Arabic, English, or follow the question) with an independent menu setting; questions and explanations switch separately


## [1.13.5] — 2026-12-13

### Changed
- perf: show catalog and quizzes before background bank loading


## [1.13.4] — 2026-12-13

### Changed
- feat: archive historical weekly league standings


### Security
- restrict direct Data API execution of the internal PIN rate-limit helpers

### Maintenance
- remove orphaned test leaderboard entries

## [1.13.3] — 2026-12-12

### Changed
- fix: harden encrypted sync and atomic saved-question persistence; refresh offline banks


## [1.13.2] — 2026-11-16

### Changed
- fix: show selected neutral answers


## [1.13.1] — 2026-11-16

### Changed
- fix: present ASE source quizzes as ordinary quizzes


## [1.13.0] — 2026-11-13

### Changed
- feat: adaptive local rival, continuous opponent balance, virtual league badges, offline legend duels


## [1.12.0] — 2026-11-13

### Changed
- feat: separate source-faithful MCQs from conceptual practice, preserve original ordering, and leave disputed keys ungraded; ASE Ch01–09 source track (21 banks / 252 questions) published as content v111


## [1.11.30] — 2026-11-06

### Changed
- offline: refresh ASE Chapter 7 fallback banks


## [1.11.29] — 2026-11-05

### Changed
- chore: refresh offline quiz bank cache for ASE Chapter 6


## [1.11.28] — 2026-11-05

### Changed
- content: replace ASE Chapter 5 banks and refresh offline cache


## [1.11.27] — 2026-11-05

### Changed
- content: ASE Chapter 3 requirements banks


## [1.11.26] — 2026-11-05

### Changed
- content: rebuild ASE Chapter 1 quiz banks and refresh offline cache


## [1.11.25] — 2026-11-05

### Changed
- fix(sw): guard first-visit activation reload and add timeout to content rpc


## [1.11.24] — 2026-11-05

### Changed
- integrate modern Driver.js 22-step guided tour with offline SVG spotlight


## [1.11.23] — 2026-11-05

### Changed
- perf: optimize achievements mastery loop, cloud sync smart diff, and chapter lookup early exit


## [1.11.22] — 2026-11-05

### Changed
- content: ASE Ch07 seven vocabulary banks (v90)


## [1.11.21] — 2026-11-05

### Changed
- content: ASE Ch07 quality models and CMM banks (v89)


## [1.11.20] — 2026-11-05

### Changed
- content: ASE Ch06 complete, 11 blocks (v88)


## [1.11.19] — 2026-11-05

### Changed
- content: ASE Ch06 six blocks (v87)


## [1.11.18] — 2026-11-04

### Changed
- content: ASE Ch06 Halstead block (v86)


## [1.11.17] — 2026-11-04

### Changed
- content: ASE Ch06 opens (2 blocks) v85


## [1.11.16] — 2026-11-04

### Changed
- content: ASE Ch04 six vocabulary banks (v84)


## [1.11.15] — 2026-11-04

### Changed
- content: ASE Ch02 rebuilt as 8 vocabulary banks (v83)


## [1.11.14] — 2026-11-04

### Changed
- content: ASE Ch02 Agile/XP/Scrum bank (v82)


## [1.11.13] — 2026-11-04

### Changed
- content: ASE Ch01 +24 (process, myths, ethics, failures) v81


## [1.11.12] — 2026-11-04

### Changed
- content: ASE Ch04 four topic banks (v80)


## [1.11.11] — 2026-11-04

### Changed
- content: ASE Ch03 T05 scope gaps (v79)


## [1.11.10] — 2026-11-04

### Changed
- content: ASE Ch05 T03 official Q5.13-5.25 (v78)


## [1.11.9] — 2026-11-04

### Changed
- content: ASE Ch05 rebuilt from official Q5.1-5.12 (v77)


## [1.11.8] — 2026-11-04

### Changed
- content: SC legacy banks merged into topic banks (v76)


## [1.11.7] — 2026-11-04

### Changed
- content: ASE Ch01-Ch03 to 8 each (v75)


## [1.11.6] — 2026-11-04

### Changed
- content: SC banks to the 8-question floor (v74)


## [1.11.5] — 2026-11-04

### Changed
- content: DM banks to the 8-question floor (v73)


## [1.11.4] — 2026-11-04

### Changed
- content: floor of 8 per bank, cyber+english (v72)


## [1.11.3] — 2026-11-04

### Changed
- content: English Ch01/Ch03 banks to 12 each (v71)


## [1.11.2] — 2026-11-04

### Changed
- content: ASE Ch03 requirements (v70)


## [1.11.1] — 2026-11-04

### Changed
- content: ASE Ch02 official MCQ banks (v69)


## [1.11.0] — 2026-11-04

### Changed
- feat: admin question QA flags tool (@aboalhasan) + offline JSON export


## [1.10.12] — 2026-11-04

### Changed
- content: ASE Ch01 rebuilt from official MCQs (v68)


## [1.10.11] — 2026-11-04

### Changed
- content: ASE/AI English explanations + authoring audit (v67)


## [1.10.10] — 2026-11-04

### Changed
- content: DM explanation cleanup + authoring audit gate (v66)


## [1.10.9] — 2026-11-04

### Changed
- content: Soft Computing audit (v65)


## [1.10.8] — 2026-11-04

### Changed
- content: Cyber Security audit, no numbers/context gaps (v64)


## [1.10.7] — 2026-11-04

### Changed
- content: Data Mining question audit, no numbers/formulas (v63)


## [1.10.6] — 2026-11-04

### Changed
- content: English Unit 3, 6 banks / 68 q (v62)


## [1.10.5] — 2026-11-04

### Changed
- content: English EN-only banks, 12 banks / 116 q (v61)


## [1.10.4] — 2026-11-04

### Changed
- content: SC depth gaps filled (v60)


## [1.10.3] — 2026-11-04

### Changed
- content: Soft Computing Ch03/04/05 + cleanup (v59)


## [1.10.2] — 2026-11-04

### Changed
- content: DM Ch05 deeper (3 banks, 24 q)


## [1.10.1] — 2026-11-04

### Changed
- content: DM Ch08 Clustering (8 banks, 64 q)


## [1.10.0] — 2026-11-04

### Changed
- منظومة الأوسمة والإنجازات (8 أوسمة متدرجة)، بطاقة مشاركة Canvas فائقة الدقة، طي إعدادات الحساب، تكريمات بطاقة اللاعب، واحتفال إنهاء الكويز


## [1.9.0] — 2026-11-02

### Changed
- معمارية نمطية للواجهات: تجزئة الكود لوحدات مستقلة، محرك ديناميكي لأساطير الدوري، ونظام استرجاع نشط محصن


## [1.8.9] — 2026-11-01

### Changed
- إعادة تصميم شاشة الأسئلة المحفوظة: بطاقات مراجعة فورية، وضع اختبر ذاكرتك (Active Recall)، ونظام صفحات للفصول الكبيرة


## [1.8.8] — 2026-11-01

### Changed
- إعادة تصميم شاشة الإحصائيات والسجل: دفتر مؤشرات موحّد، منحنى تطوّر تكيّفي، وسجل محاولات بنظام الصفحات والفلترة حسب المادة


## [1.8.7] — 2026-10-31

### Changed
- Collapsible legends shelf at bottom, pure circular cartoon avatars without badges, and QR code camera scanner for joining duel rooms


## [1.8.6] — 2026-10-31

### Changed
- Add authentic user photo avatars for football legend rivals across league and arena


## [1.8.5] — 2026-10-31

### Changed
- Integrate football legend competitors into weekly and all-time league boards


## [1.8.4] — 2026-10-31

### Changed
- Distinct geometric shapes, badges and arena styles for football legend rivals


## [1.8.3] — 2026-10-31

### Changed
- محاكاة إدراكية بشرية متكاملة للأساطير في طور المبارزة VS


## [1.8.2] — 2026-10-31

### Changed
- إضافة تحدي أساطير كرة القدم بمحاكي التفكير البشري والديناميكية الحرارية


## [1.8.1] — 2026-10-28

### Changed
- ترقية واجهة المبارزة المباشرة: لوحة نتائج بطولية، تبديل فوري للترجمة، وتوسيع المساحة البصرية


## [1.8.0] — 2026-10-28

### Changed
- مبارزة مباشرة 1 ضد 1: تنافس حي برمز 4 أرقام ونقاط السرعة وتزامن الحضور بدون ضغط قاعدة البيانات


## [1.7.19] — 2026-10-28

### Changed
- دوري متطور: فلتر أسابيع احترافي، شيمر وسكيليتون لودر فوري، كاش SWR وتحسين التباين في الداكن والفاتح


## [1.7.18] — 2026-10-28

### Changed
- content: add Data Mining Chapters 6–7 quiz banks


## [1.7.17] — 2026-10-28

### Changed
- إلغاء شارة الإشعار عن أيقونة المحفوظات في الشريط العلوي نهائياً


## [1.7.16] — 2026-10-28

### Changed
- توحيد لون وموقع شارات الإشعارات والمحفوظات في الشريط العلوي


## [1.7.15] — 2026-10-28

### Changed
- توحيد الهوية البصرية ونظام الألوان وإلغاء التنافر اللوني


## [1.7.14] — 2026-10-28

### Changed
- chore: cache Data Mining chapters 4 and 5


## [1.7.13] — 2026-10-27

### Changed
- زيادة المسافات بين أزرار الخيارات والشرائح وتأكيد تسجيل الحساب


## [1.7.12] — 2026-10-27

### Changed
- content: Data Mining Chapters 2–3 topic banks


## [1.7.11] — 2026-10-27

### Changed
- content: Data Mining Chapter 1 topic-bank replacement


## [1.7.10] — 2026-10-27

### Changed
- content: retire superseded Cyber Security Chapter 6 banks


## [1.7.9] — 2026-10-27

### Changed
- content: publish cleaned Cyber Security Chapters 4 and 5


## [1.7.8] — 2026-10-26

### Changed
- content: Cyber chapter 3 rebuilt (103 questions, 9 banks) — crossed-out material removed, no handout references, no length tell


## [1.7.7] — 2026-10-26

### Changed
- content: chapters 1 and 2 no longer refer to the handout — 163 questions reworded to stand on their own


## [1.7.6] — 2026-10-26

### Changed
- content: Cyber chapter 2 rewritten (92 questions, 8 banks) — aligned to the doctor's focus, one fact per question, no length tell


## [1.7.5] — 2026-10-26

### Changed
- content: Cyber chapter 1 rewritten (71 questions, 6 banks) — plainer wording, no repeated concepts, no length or formula tell


## [1.7.4] — 2026-10-24

### Changed
- إصلاح عمل الـ PWA أوفلاين بالكامل وإزالة استعلامات النسخ المانعة لتحميل الـ CSS بدون إنترنت وتضمين ملفات KaTeX في التخزين المسبق


## [1.7.3] — 2026-10-24

### Changed
- اعتماد أفاتار قياسي نظيف وحل تداخل لون الخلفية الصفراء لصور المستخدمين بدون صورة شخصية


## [1.7.2] — 2026-10-24

### Changed
- مزامنة تلقائية في الخلفية بين الأوفلاين والأونلاين مع دعم إعادة المحاولة ودمج السجل والنتائج


## [1.7.1] — 2026-10-24

### Changed
- ui: 3d tactile option push and Duolingo pop/shake feedback, in-app offline banner, and calm review card styling


## [1.7.0] — 2026-10-23

### Changed
- feat: tap a league row to see that classmate's public card (avatar, rank, answers, accuracy, top subjects - this week only, never the handle)


## [1.6.3] — 2026-10-23

### Changed
- league: the join card says sign up (the Telegram bot is gone) and opens the sign-up sheet; ROADMAP records the public player card


## [1.6.2] — 2026-10-23

### Changed
- sign-out now wipes this device's records (history, bookmarks, best scores) after syncing them up; the account keeps them


## [1.6.1] — 2026-10-23

### Changed
- fix: after a link or a manual sync the stats/bookmarks re-read the merged copy instead of waiting for a reload


## [1.6.0] — 2026-10-23

### Changed
- feat: resume a quiz after an accidental refresh, sign-out warning, saved-account login with handle+PIN, swipe-down sheets, linked devices are told to enter the PIN


## [1.5.2] — 2026-10-23

### Changed
- fix: a link request clears the signed-out guard, and a stall on the QR now explains itself (missing account row, expired code) instead of spinning


## [1.5.1] — 2026-10-23

### Changed
- fix: the QR link hands the approving device all six digits; the login link is a real button with a QR icon; the avatar picker opens one row with إظهار المزيد and a «بدون» tile


## [1.5.0] — 2026-10-23

### Changed
- feat: change the 4-digit PIN from the account page (portal_change_pin, same rate limits as login)


## [1.4.5] — 2026-10-23

### Changed
- account: deleting the account or signing out also wipes the stored PIN; a wrong PIN now says so


## [1.4.4] — 2026-10-23

### Changed
- sound: the mute choice is remembered across reloads (it now lives in the burger menu)


## [1.4.3] — 2026-10-23

### Changed
- top bar: the saved shortcut is always visible; the sound toggle now lives in the burger menu only


## [1.4.2] — 2026-10-23

### Changed
- content: Cyber chapter 6 published (13 banks / 258 questions); precache refreshed for offline installs


## [1.4.1] — 2026-10-23

### Changed
- content: Cyber chapter 5 published (17 banks / 346 questions); precache list refreshed so offline installs pick up the new banks


## [1.4.0] — 2026-10-22

### Changed
- notifications name the new topic, chapter and subject; the topic badge sits with the card chips; the tab icon is the transparent white-Q logo


## [1.3.1] — 2026-10-22

### Changed
- the translation icon stays fixed in every app bar


## [1.3.0] — 2026-10-22

### Changed
- the language switch is now one translation icon (yellow for Arabic) before the bell, and a refresh no longer flashes the old header or language state


## [1.2.3] — 2026-10-22

### Changed
- the browser tab and app name are just MCSQuiz; fix the chapter word


## [1.2.2] — 2026-10-22

### Changed
- chapters stay plain numbers, topics are numbered inside the card (1.1, 1.2)


## [1.2.1] — 2026-10-22

### Changed
- the chapter chips show the numbered chapter (1.1, 1.2 …)


## [1.2.0] — 2026-10-22

### Changed
- the card title no longer repeats the subject, chapters are numbered 1.1/1.2, the login card has a close button, and the modals follow the light theme


## [1.1.1] — 2026-10-22

### Changed
- fix: a tour step whose target is not on screen yet keeps its text visible instead of leaving a blank overlay


## [1.1.0] — 2026-10-22

### Changed
- feat: rate-limited PIN, encrypted personal payload, row-scoped tables, account deletion, vendored Supabase client, strict CSP, crash reporting


## [1.0.3] — 2026-10-22

### Changed
- chore: vendor the Supabase client locally and add strict CSP/security headers


## [1.0.2] — 2026-10-22

### Changed
- fix: a league request timeout no longer stays armed after the request settles


## [1.0.1] — 2026-10-22

### Changed
- chore: dedupe the service-worker precache list


### Added
- Deep audits: `tools/audit.py` (silent failures, dead code, orphan ids, unclosed timers) and
  `tools/audit_runtime.js` (live timers, unhandled rejections, storage keys after a session).

## [1.0.0] — 2026-10-22

### Added
- Accounts with a permanent handle and a 4-digit PIN; device linking by code/QR; profile name and avatar.
- Weekly league with subject filters, a share card, and per-device checks.
- Content portal (Supabase): the agent publishes banks, the app pulls a tiny manifest and caches it.
- Offline-first shell: the service worker caches the app, the manifest and every bank.
- Notifications: a bell with an unread count, a sheet, mark-as-read, and a one-time toast.
- Two question models per chapter (النموذج أ / النموذج ب), 38 banks across six subjects.
- Question language switch (ع / EN) in the quiz, the results and the saved view.
- Statistics screen with a period filter, a trend chart with the 60% pass mark, and per-subject facts.
- Cross-device sync that **merges** both copies: bookmarks are a union, the best score keeps the
  higher value, history is a union, and removals/clears travel as timestamps.

### Changed
- Versioning moved from build counters (`v100`) to SemVer; the service-worker cache follows it.
- The leave guard warns whenever a **started** quiz is abandoned, not only after the first answer.

### Fixed
- The pause overlay no longer survives leaving a quiz (it blocked the next attempt).
- A different account on the same device no longer inherits the previous account's data.
- A stale device can no longer overwrite newer data from another device.
- The quiz clock is stopped on every exit path (it used to tick after leaving).
- Silent network failures in the league sync and the background upload are now logged.
