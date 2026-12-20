// Guided tour: walks a new user through planning a trip, one screen and one control at a time.
// Each step opens the screen it talks about and highlights the control (by CSS selector).
import { getLang } from "./i18n";

export type TourScreen = "home" | "flights" | "hotels" | "alerts" | "setup";
export interface TourStep {
  screen: TourScreen;
  target: string; // CSS selector of the highlighted control; the first match that exists is used
  he: [string, string]; // title, text
  en: [string, string];
}

export const TOUR: TourStep[] = [
  {
    screen: "home", target: "#sec-trips",
    he: ["הטיולים שלך", "כל כרטיס הוא טיול: המסלול, כמה ימים נשארו והמחיר האחרון שנמצא. לחיצה על כרטיס פותחת את הטיול."],
    en: ["Your trips", "Each card is a trip: the route, the days left and the last price found. Tap a card to open the trip."],
  },
  {
    screen: "home", target: "#trip-new",
    he: ["טיול חדש", "יוצרים כאן טיול חדש וממלאים מאיפה, לאן, מתי וכמה נוסעים."],
    en: ["New trip", "Start a new trip here and fill in from where, to where, when and how many travellers."],
  },
  {
    screen: "home", target: "#sec-ask",
    he: ["תכנון עם AI", "אפשר גם לכתוב במילים, למשל: \"5 אנשים מתל אביב ללונדון בסוף יולי ואז לקלוז'\". ה-AI ממלא את הטיול, ואתם בודקים ומאשרים."],
    en: ["Plan with AI", "Or just write it, e.g. \"5 people from Tel Aviv to London end of July, then Cluj\". The AI fills in the trip and you check it."],
  },
  {
    screen: "setup", target: "[data-kind]",
    he: ["טיול רגיל או קבוצתי", "טיול רגיל: נוסעים יחד מאותה עיר. טיול קבוצתי: כמה קבוצות יוצאות מערים שונות ונפגשות בעיר אחת, והאפליקציה מחפשת את עיר המפגש המשתלמת."],
    en: ["Simple or group trip", "Simple: everyone flies together from one city. Group: several groups leave from different cities and meet in one place; the app finds the best meeting city."],
  },
  {
    screen: "setup", target: "#settings",
    he: ["פרטי הטיול", "שדות התעופה (אפשר כמה, למשל TLV או כמה שדות בלונדון), טווח תאריכים גמיש, מספר נוסעים, ושמירה. רק טיסות ישירות נבדקות."],
    en: ["Trip details", "Airports (several are fine, e.g. all London airports), a flexible date range, travellers, then Save. Only direct flights are checked."],
  },
  {
    screen: "flights", target: "#sec-search",
    he: ["חיפוש טיסות", "כאן מחפשים. האפליקציה בודקת את Google Flights, וויז אייר וריינאייר במקביל ומראה התקדמות."],
    en: ["Search flights", "Search here. The app checks Google Flights, Wizz Air and Ryanair together and shows its progress."],
  },
  {
    screen: "flights", target: "#sec-flights, #more",
    he: ["3 האפשרויות הטובות", "מוצגות 3 האפשרויות הזולות. כל השאר נמצא תחת \"עוד\". לחיצה על הזמנה פותחת את אתר החברה עם הטיסה."],
    en: ["The 3 best options", "The 3 cheapest options come first; everything else is under \"More\". Book opens the airline's site on that flight."],
  },
  {
    screen: "hotels", target: "#sec-hotels",
    he: ["מלונות לכל עצירה", "לכל עיר בטיול יש קישורים למלונות לתאריכים ולמספר האנשים, ולמטה סיכום עלות הטיול."],
    en: ["Hotels for each stop", "Each city in the trip gets hotel links for its dates and people, with the trip's total cost below."],
  },
  {
    screen: "alerts", target: "#sec-alerts",
    he: ["התראות מחיר", "האפליקציה לאנדרואיד בודקת מחירים לבד כמה פעמים ביום ומתריעה כשהמחיר יורד (באתר זה יגיע בקרוב). כאן גם רואים את היסטוריית המחירים."],
    en: ["Price alerts", "The Android app checks prices by itself a few times a day and tells you when they drop (coming soon on the web). Price history is here too."],
  },
  {
    screen: "flights", target: "#cur, #lang",
    he: ["מטבע ושפה", "מחליפים בין דולר, יורו ושקל, ובין עברית לאנגלית."],
    en: ["Currency and language", "Switch between USD, EUR and ILS, and between Hebrew and English."],
  },
  {
    screen: "home", target: "#feedback-top, #feedback",
    he: ["משוב", "משהו לא ברור, לא עובד או חסר? בכפתור הזה (למעלה בכל מסך) שולחים משוב, והוא מגיע ישר אליי. אפשר לחזור לסיור הזה מתי שרוצים."],
    en: ["Feedback", "Something unclear, broken or missing? Send feedback with this button (at the top of every screen) and it comes straight to me. You can replay this tour any time."],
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
