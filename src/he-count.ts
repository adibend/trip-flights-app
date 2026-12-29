// Hebrew counts agree with the noun's gender: "שתי מזוודות" (feminine), "שני נוסעים" (masculine),
// "מזוודה אחת", not "שני מזוודות" or "1 מזוודות". heAgree() fixes both kinds of text:
// - app strings filled with a number ("{n} מזוודות" with n = 1 or 2) get the words;
// - written text (the AI's answers) gets the number word in the noun's gender.
// Only nouns in the table are touched, so "יום שני" and the like stay as they are.

type G = "f" | "m";
/** plural → [singular, gender]. Multi-word nouns: the head word decides. */
const NOUNS: Record<string, [string, G]> = {
  מזוודות: ["מזוודה", "f"], טיסות: ["טיסה", "f"], עצירות: ["עצירה", "f"], בדיקות: ["בדיקה", "f"], הצעות: ["הצעה", "f"],
  קבוצות: ["קבוצה", "f"], בקשות: ["בקשה", "f"], שניות: ["שנייה", "f"], דקות: ["דקה", "f"], שעות: ["שעה", "f"], ערים: ["עיר", "f"],
  "ערי מפגש": ["עיר מפגש", "f"], חבילות: ["חבילה", "f"], חברות: ["חברה", "f"], משפחות: ["משפחה", "f"], אפשרויות: ["אפשרות", "f"],
  נוסעים: ["נוסע", "m"], לילות: ["לילה", "m"], אנשים: ["אדם", "m"], טיולים: ["טיול", "m"], מסלולים: ["מסלול", "m"], ימים: ["יום", "m"],
  מבוגרים: ["מבוגר", "m"], ילדים: ["ילד", "m"], חדרים: ["חדר", "m"], תיקים: ["תיק", "m"], טרולים: ["טרולי", "m"], קטעים: ["קטע", "m"],
  שדות: ["שדה", "m"], "שדות תעופה": ["שדה תעופה", "m"], כרטיסים: ["כרטיס", "m"], מקורות: ["מקור", "m"], שבועות: ["שבוע", "m"],
  חודשים: ["חודש", "m"], קילו: ["קילו", "m"],
};
/** Number words before a noun (construct): [masculine, feminine]. */
const WORDS: [string, string][] = [
  ["שני", "שתי"], ["שלושה", "שלוש"], ["ארבעה", "ארבע"], ["חמישה", "חמש"], ["שישה", "שש"],
  ["שבעה", "שבע"], ["שמונה", "שמונה"], ["תשעה", "תשע"], ["עשרה", "עשר"],
];
const ALL_WORDS = new Map<string, [string, string]>(WORDS.flatMap((w) => [[w[0], w], [w[1], w]]));
const nounAlt = Object.keys(NOUNS).sort((a, b) => b.length - a.length).join("|");
const START = "(^|[\\s(\"'״׳\\-–—:,])";
// Hebrew letters that can be glued before a number word: ו ל ב כ מ ה ש.
const PREFIX = "([ולבכמהש]?)";

const digitRe = new RegExp(`${START}([12]) (ה?)(${nounAlt})(?=$|[^\\u05D0-\\u05EA])`, "g");
const wordRe = new RegExp(`${START}${PREFIX}(${[...ALL_WORDS.keys()].sort((a, b) => b.length - a.length).join("|")}) (ה?)(${nounAlt})(?=$|[^\\u05D0-\\u05EA])`, "g");
const SINGULAR = new Map(Object.values(NOUNS).map(([one, g]) => [one, g] as const));
const singAlt = [...SINGULAR.keys()].sort((a, b) => b.length - a.length).join("|");
const singRe = new RegExp(`${START}${PREFIX}(${singAlt}) (אחד|אחת)(?=$|[^\\u05D0-\\u05EA])`, "g");
const oneRe = new RegExp(`${START}${PREFIX}(${nounAlt}) (אחד|אחת)(?=$|[^\\u05D0-\\u05EA])`, "g");

// "שני ה-20 ק״ג" in a bags text means two 20 kg suitcases: feminine.
const kgRe = new RegExp(`${START}${PREFIX}(${[...ALL_WORDS.keys()].sort((a, b) => b.length - a.length).join("|")}) (ה-?\\d+ ק[״"]ג)`, "g");

export function heAgree(text: string): string {
  return text
    .replace(kgRe, (_all, pre: string, glue: string, word: string, kg: string) => `${pre}${glue}${ALL_WORDS.get(word)![1]} ${kg}`)
    // "1 מזוודות" → "מזוודה אחת"; "2 מזוודות" → "שתי מזוודות"; "2 הנוסעים" → "שני הנוסעים".
    .replace(digitRe, (all, pre: string, n: string, the: string, noun: string) => {
      const [one, g] = NOUNS[noun];
      if (n === "1") return the ? all : `${pre}${one} ${g === "f" ? "אחת" : "אחד"}`;
      return `${pre}${g === "f" ? "שתי" : "שני"} ${the}${noun}`;
    })
    // "שני מזוודות" → "שתי מזוודות"; "שלוש נוסעים" → "שלושה נוסעים".
    .replace(wordRe, (_all, pre: string, glue: string, word: string, the: string, noun: string) => {
      const [m, f] = ALL_WORDS.get(word)!;
      return `${pre}${glue}${NOUNS[noun][1] === "f" ? f : m} ${the}${noun}`;
    })
    // "מזוודה אחד" → "מזוודה אחת".
    .replace(singRe, (_all, pre: string, glue: string, one: string) => `${pre}${glue}${one} ${SINGULAR.get(one) === "f" ? "אחת" : "אחד"}`)
    // "מזוודות אחת" → "מזוודה אחת".
    .replace(oneRe, (_all, pre: string, glue: string, noun: string) => {
      const [one, g] = NOUNS[noun];
      return `${pre}${glue}${one} ${g === "f" ? "אחת" : "אחד"}`;
    });
}
