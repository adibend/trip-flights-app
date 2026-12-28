// Guided tour: walks a new user through planning a trip, one screen and one control at a time.
// Each step opens the screen it talks about and highlights the control (by CSS selector).
import { getLang } from "./i18n";

export type TourScreen = "home" | "flights" | "hotels" | "bags" | "alerts" | "setup";
export interface TourStep {
  screen: TourScreen;
  target: string; // CSS selector of the highlighted control; the first match that exists is used
  he: [string, string]; // title, text
  en: [string, string];
}

export const TOUR: TourStep[] = [
  {
    screen: "home", target: "#start-search",
    he: ["לאן טסים?", "מתחילים כאן: כותבים עיר או מדינה, או בוחרים אחד היעדים שמתחת. אחר כך שלושה צעדים קצרים: מאיפה, מתי ומי טס."],
    en: ["Where to?", "Start here: type a city or country, or tap one of the places below. Then three short steps: from where, when and who's flying."],
  },
  {
    screen: "home", target: "#start-ai",
    he: ["כתבו במילים", "אפשר גם פשוט לכתוב, למשל: \"5 אנשים מתל אביב ללונדון בסוף יולי ואז לקלוז'\". ה-AI ממלא את הטיול, ואתם בודקים ומאשרים."],
    en: ["Say it in words", "Or just write it, e.g. \"5 people from Tel Aviv to London end of July, then Cluj\". The AI fills in the trip and you check it."],
  },
  {
    screen: "home", target: "#start-group",
    he: ["נפגשים באמצע", "כמה קבוצות יוצאות מערים שונות ונפגשות ביעד אחד? האפליקציה מחפשת את עיר המפגש המשתלמת לכולם."],
    en: ["Meet in the middle", "Several groups leaving from different cities to one destination? The app finds the meeting city that's cheapest for everyone."],
  },
  {
    screen: "home", target: "#sec-trips, #trip-new",
    he: ["הטיולים שלי", "כל טיול שתכננתם מופיע כאן עם המחיר האחרון. לחיצה על כרטיס פותחת אותו."],
    en: ["My trips", "Every trip you plan shows here with its latest price. Tap a card to open it."],
  },
  {
    screen: "flights", target: "#sec-search",
    he: ["חיפוש טיסות", "האפליקציה בודקת יחד את Google Flights, וויז אייר וריינאייר, רק טיסות ישירות, ומראה התקדמות."],
    en: ["Search flights", "The app checks Google Flights, Wizz Air and Ryanair together, direct flights only, and shows its progress."],
  },
  {
    screen: "flights", target: "#sec-flights, #more, #sec-search",
    he: ["3 האפשרויות הטובות", "הזולות מוצגות ראשונות, וכל השאר תחת \"עוד\". \"להזמנה\" פותח את אתר החברה על הטיסה."],
    en: ["The 3 best options", "The cheapest come first, everything else is under \"More\". Book opens the airline's site on that flight."],
  },
  {
    screen: "setup", target: "#settings",
    he: ["עריכה", "כפתור העריכה בראש הטיול פותח את כל הפרטים: תאריכים גמישים, עצירות, שעות, שם הטיול ומחיקה."],
    en: ["Edit", "The Edit button at the top of a trip opens every detail: flexible dates, stops, times, the trip's name and delete."],
  },
  {
    screen: "hotels", target: "#sec-hotels, #sec-empty",
    he: ["מלונות לכל עצירה", "אחרי שיש טיסה, כל עיר בטיול מקבלת קישורים למלונות לתאריכים ולמספר האנשים, וסיכום עלות הטיול."],
    en: ["Hotels for each stop", "Once you have a flight, each city gets hotel links for its dates and people, plus the trip's total cost."],
  },
  {
    screen: "bags", target: "#sec-bags-who, #sec-empty",
    he: ["מזוודות", "כותבים כמה ק״ג כל נוסע לוקח, והאפליקציה מחשבת את הדרך הזולה לפי הכללים של כל חברת תעופה, כולל חלוקת מזוודות במשפחה."],
    en: ["Bags", "Enter how many kg each traveller takes, and the app works out the cheapest way by each airline's rules, including sharing bags in the family."],
  },
  {
    screen: "alerts", target: "#sec-alerts, #sec-empty",
    he: ["מעקב מחיר", "האפליקציה שומרת את המחיר ובודקת אותו שוב כמה פעמים ביום (באנדרואיד), ומתריעה כשהוא יורד."],
    en: ["Price watch", "The app keeps the price and checks it again a few times a day (on Android), and tells you when it drops."],
  },
  {
    screen: "home", target: "#acct",
    he: ["החשבון וההגדרות", "כאן מתחברים, ומחליפים מטבע (דולר, יורו, שקל) ושפה."],
    en: ["Account and settings", "Sign in here, and switch the currency (USD, EUR, ILS) and the language."],
  },
  {
    screen: "home", target: "#feedback-top",
    he: ["משוב", "משהו לא ברור, לא עובד או חסר? כאן שולחים משוב, והוא מגיע ישר אליי. אפשר לחזור לסיור הזה מתפריט החשבון."],
    en: ["Feedback", "Something unclear, broken or missing? Send feedback here and it comes straight to me. You can replay this tour from the account menu."],
  },
];

export function tourCard(i: number): string {
  const step = TOUR[i];
  const [title, text] = getLang() === "he" ? step.he : step.en;
  const he = getLang() === "he";
  const last = i === TOUR.length - 1;
  return `<div class="tour" role="dialog" aria-modal="false" aria-labelledby="tour-title">
    <div class="tour-card">
      <p class="tour-count">${i + 1} / ${TOUR.length}</p>
      <h3 id="tour-title">${title}</h3>
      <p>${text}</p>
      <div class="tour-btns">
        <button class="ghost" id="tour-skip">${he ? "סיום" : "Close"}</button>
        ${i > 0 ? `<button class="ghost" id="tour-back">${he ? "הקודם" : "Back"}</button>` : ""}
        <button class="primary" id="tour-next">${last ? (he ? "סיימתי" : "Done") : he ? "הבא" : "Next"}</button>
      </div>
    </div>
  </div>`;
}

/** Highlights the step's control and scrolls it into view; returns false if nothing matched. */
export function highlight(i: number, scroll = true): boolean {
  document.querySelectorAll(".tour-hi").forEach((e) => e.classList.remove("tour-hi"));
  const el = TOUR[i].target.split(",").map((s) => document.querySelector(s.trim())).find(Boolean) as HTMLElement | undefined;
  if (!el) return false;
  el.classList.add("tour-hi");
  if (scroll) el.scrollIntoView({ block: "center", behavior: "smooth" });
  return true;
}
