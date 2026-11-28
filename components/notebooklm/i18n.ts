/**
 * Bilingual active-voice microcopy for NotebookLM × LearnHarness surfaces.
 * Avoids generic labels ("Submit", "OK"); every button states its exact action.
 */

import type { ResolvedNotebookLMLanguage } from "@/src/core";

export interface NotebookLMCopy {
	dir: "rtl" | "ltr";
	steps: {
		research: string;
		video: string;
		quiz: string;
		dag: string;
		teach: string;
	};
	workspace: {
		badge: string;
		expand: string;
		collapse: string;
		viewVideo: string;
		viewQuiz: string;
		sourcesCount: (n: number) => string;
		retry: string;
		authHint: string;
		reinforcementTitle: string;
		reinforcementFlashcards: string;
		reinforcementVideo: string;
		reinforcementStarted: string;
	};
	video: {
		preparingTitle: string;
		preparingHint: string;
		readyTitle: string;
		speedLabel: string;
		summaryToggleShow: string;
		summaryToggleHide: string;
		sourcesToggle: string;
		askTitle: string;
		askPlaceholder: string;
		askSubmit: string;
		askZeroTokens: string;
		startQuizCta: string;
		quizPreparingBadge: string;
		quizReadyBadge: string;
		videoUnavailableNote: string;
	};
	quiz: {
		title: string;
		subtitle: string;
		progress: (current: number, total: number) => string;
		dontKnow: string;
		confidenceLabel: string;
		confidenceLow: string;
		confidenceMedium: string;
		confidenceHigh: string;
		reasoningLabel: string;
		reasoningPlaceholder: string;
		prevQuestion: string;
		nextQuestion: string;
		gradeQuiz: string;
		grading: string;
		shortcutsHint: string;
		matrixTitle: string;
		masteredLabel: string;
		fragileLabel: string;
		gapLabel: string;
		yourAnswer: string;
		correctAnswer: string;
		handoffCta: string;
		handingOff: string;
		handedOffBadge: string;
		retakeQuiz: string;
		focusWeakFlashcards: string;
		focusWeakVideo: string;
	};
}

const FA_COPY: NotebookLMCopy = {
	dir: "rtl",
	steps: {
		research: "منبع‌یابی",
		video: "فیلم آموزشی",
		quiz: "آزمون تشخیصی",
		dag: "نقشه DAG",
		teach: "آموزش تطبیقی",
	},
	workspace: {
		badge: "استودیو NotebookLM",
		expand: "باز کردن پنل فیلم و آزمون",
		collapse: "جمع کردن پنل",
		viewVideo: "فیلم آموزشی",
		viewQuiz: "آزمون و کارنامه",
		sourcesCount: (n) => `${n} منبع مستند`,
		retry: "تلاش مجدد",
		authHint: "نشست NotebookLM منقضی شده یا تنظیم نشده است. در ترمینال دستور زیر را اجرا کنید و دوباره امتحان کنید:",
		reinforcementTitle: "محتوای تقویتی تولیدشده",
		reinforcementFlashcards: "ساخت فلش‌کارت نقاط ضعف",
		reinforcementVideo: "ساخت ویدیوی کوتاه نقاط ضعف",
		reinforcementStarted: "تولید در پس‌زمینه شروع شد",
	},
	video: {
		preparingTitle: "در حال آماده‌سازی فیلم آموزشی و آزمون تشخیصی",
		preparingHint: "ساخت فیلم در NotebookLM معمولاً ۲ تا ۵ دقیقه زمان می‌برد؛ آزمون هم‌زمان در پس‌زمینه آماده می‌شود.",
		readyTitle: "فیلم آموزشی",
		speedLabel: "سرعت",
		summaryToggleShow: "نمایش نقشه ذهنی متنی",
		summaryToggleHide: "پنهان کردن خلاصه متنی",
		sourcesToggle: "منابع استفاده‌شده",
		askTitle: "پرسش مستقیم از محتوای فیلم و منابع",
		askPlaceholder: "سوالی درباره این فیلم دارید بپرسید…",
		askSubmit: "بپرس از منابع",
		askZeroTokens: "روی سهمیه NotebookLM (۰ توکن API)",
		startQuizCta: "فیلم را دیدم — شروع آزمون تشخیصی",
		quizPreparingBadge: "آزمون در حال آماده‌سازی…",
		quizReadyBadge: "آزمون آماده است",
		videoUnavailableNote: "فیلم این جلسه آماده نشد؛ می‌توانید نقشه متنی را بخوانید و مستقیم آزمون تشخیصی را شروع کنید.",
	},
	quiz: {
		title: "آزمون تشخیصی محتوامحور",
		subtitle: "پاسخ‌ها + میزان اطمینان شما مستقیماً برای چیدن نقشه یادگیری (DAG) در LearnHarness استفاده می‌شوند.",
		progress: (c, t) => `سوال ${c} از ${t}`,
		dontKnow: "نمی‌دانم (ثبت به‌عنوان شکاف یادگیری)",
		confidenceLabel: "چقدر از این پاسخ مطمئن هستید؟",
		confidenceLow: "حدس / کم",
		confidenceMedium: "متوسط",
		confidenceHigh: "مطمئن",
		reasoningLabel: "چرا این گزینه؟ (اختیاری — به معلم کمک می‌کند مدل ذهنی‌تان را ببیند)",
		reasoningPlaceholder: "استدلال کوتاه خود را بنویسید…",
		prevQuestion: "سوال قبلی",
		nextQuestion: "سوال بعدی",
		gradeQuiz: "تحلیل نقاط ضعف و ساخت کارنامه",
		grading: "در حال تحلیل…",
		shortcutsHint: "میانبرها: کلیدهای ۱ تا ۴ برای انتخاب گزینه، Enter برای سوال بعد",
		matrixTitle: "ماتریس تسلط و نقاط کور شما",
		masteredLabel: "تسلط واقعی",
		fragileLabel: "شانسی / کم‌اطمینان",
		gapLabel: "شکاف / سوءبرداشت",
		yourAnswer: "پاسخ شما",
		correctAnswer: "پاسخ صحیح",
		handoffCta: "ساخت نقشه یادگیری (DAG) و شروع آموزش تطبیقی",
		handingOff: "در حال انتقال به معلم LearnHarness…",
		handedOffBadge: "منتقل‌شده به LearnHarness",
		retakeQuiz: "انجام دوباره آزمون",
		focusWeakFlashcards: "فلش‌کارت نقاط ضعف",
		focusWeakVideo: "ویدیوی کوتاه نقاط ضعف",
	},
};

const EN_COPY: NotebookLMCopy = {
	dir: "ltr",
	steps: {
		research: "Research",
		video: "Overview Video",
		quiz: "Diagnostic Quiz",
		dag: "DAG Plan",
		teach: "Adaptive Teach",
	},
	workspace: {
		badge: "NotebookLM Studio",
		expand: "Open video & quiz panel",
		collapse: "Collapse panel",
		viewVideo: "Overview Video",
		viewQuiz: "Quiz & Mastery",
		sourcesCount: (n) => `${n} grounded source${n === 1 ? "" : "s"}`,
		retry: "Retry generation",
		authHint: "NotebookLM authentication is missing or expired. Run this command in your terminal, then retry:",
		reinforcementTitle: "Targeted reinforcement artifacts",
		reinforcementFlashcards: "Generate weak-spot flashcards",
		reinforcementVideo: "Generate weak-spot mini video",
		reinforcementStarted: "Generation started in background",
	},
	video: {
		preparingTitle: "Preparing overview video & diagnostic quiz",
		preparingHint: "NotebookLM Video Overviews typically take 2–5 minutes; the diagnostic quiz is generated in parallel.",
		readyTitle: "Overview Video",
		speedLabel: "Speed",
		summaryToggleShow: "Show text orientation",
		summaryToggleHide: "Hide text orientation",
		sourcesToggle: "Grounded sources",
		askTitle: "Ask directly about the video & sources",
		askPlaceholder: "Ask a clarifying question about what you watched…",
		askSubmit: "Query sources",
		askZeroTokens: "Runs on NotebookLM quota (0 API tokens)",
		startQuizCta: "Finished watching — start diagnostic quiz",
		quizPreparingBadge: "Quiz generating…",
		quizReadyBadge: "Quiz ready",
		videoUnavailableNote: "The video did not finish for this session; review the grounded summary below and proceed straight to the diagnostic quiz.",
	},
	quiz: {
		title: "Content-Grounded Diagnostic Quiz",
		subtitle: "Your answers, confidence, and reasoning directly shape the LearnHarness DAG so teaching targets real gaps.",
		progress: (c, t) => `Question ${c} of ${t}`,
		dontKnow: "I don't know (mark as learning gap)",
		confidenceLabel: "How confident are you?",
		confidenceLow: "Guess / Low",
		confidenceMedium: "Medium",
		confidenceHigh: "High",
		reasoningLabel: "Think out loud (optional — helps the teacher spot misconceptions)",
		reasoningPlaceholder: "Briefly note why you picked this…",
		prevQuestion: "Previous",
		nextQuestion: "Next question",
		gradeQuiz: "Analyze mastery & gaps",
		grading: "Analyzing…",
		shortcutsHint: "Shortcuts: 1–4 to pick an option, Enter for next",
		matrixTitle: "Your Mastery & Blind-Spot Matrix",
		masteredLabel: "Mastered",
		fragileLabel: "Fragile / Lucky",
		gapLabel: "Gap / Misconception",
		yourAnswer: "Your answer",
		correctAnswer: "Correct answer",
		handoffCta: "Build DAG plan & start adaptive teaching",
		handingOff: "Handing off to LearnHarness Teacher…",
		handedOffBadge: "Handed off to LearnHarness",
		retakeQuiz: "Retake quiz",
		focusWeakFlashcards: "Weak-spot flashcards",
		focusWeakVideo: "Weak-spot mini video",
	},
};

export function notebookLMCopy(language: ResolvedNotebookLMLanguage): NotebookLMCopy {
	return language === "fa" ? FA_COPY : EN_COPY;
}
