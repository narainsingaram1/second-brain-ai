import { shiftDay } from "./nudges";
import { getLocalDateString } from "./habitStreaks";

/**
 * Reads the date, time and "remind me" out of something typed in a hurry: "submit essay monday 5pm",
 * "remind me to call mom in 2 hours". Plain rules, so it is instant and works with no AI key.
 */
export interface WhenText { /** The words left once the date and time are taken out. */ title: string; dueDate?: string; dueTime?: string; remindAt?: string }

const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DAY = "(?:sun|mon|tues?|wed(?:nes)?|thu(?:rs?)?|fri|sat(?:ur)?)", MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const LEAD = "(?:\\b(?:due|by|on|for|before|this|at)\\s+)*";
const pad = (n: number) => String(n).padStart(2, "0");
const NUMBERS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, ten: 10 };
const amount = (word: string) => NUMBERS[word.toLowerCase()] ?? Number(word);

export function parseWhen(input: string, now = new Date()): WhenText {
  let text = ` ${input.trim()} `;
  const today = getLocalDateString(now), minuteNow = now.getHours() * 60 + now.getMinutes();
  let date: string | undefined, time: string | undefined, loose = false, exact: Date | undefined, due = false;
  /** Uses the first match and takes its words out. A match that isn't really a date stays in the text. */
  const take = (pattern: string, use: (m: RegExpMatchArray) => boolean | void) => {
    const match = text.match(new RegExp(pattern, "i"));
    if (match && use(match) !== false) text = text.replace(match[0], " ");
  };

  const asked = /^\s*(?:please\s+)?(?:remind me|reminder|don'?t (?:let me )?forget)\b[\s:,]*(?:(?:to|about|that|of)\b\s*)?/i.exec(text);
  if (asked) text = ` ${text.slice(asked[0].length)}`;

  take(`\\b(?:due\\s+)?in\\s+(\\d{1,3}|an?|one|two|three|four|five|six|seven|ten)\\s*(minutes?|mins?|hours?|hrs?|days?|weeks?)\\b`, (m) => {
    const n = amount(m[1]), unit = m[2].toLowerCase();
    due = /^due/i.test(m[0]);
    if (unit.startsWith("m") || unit.startsWith("h")) exact = new Date(now.getTime() + n * (unit.startsWith("h") ? 60 : 1) * 60_000);
    else date = shiftDay(today, n * (unit.startsWith("w") ? 7 : 1));
  });
  if (!date && !exact) take(`${LEAD}\\b(today|tonight|tomorrow|tmrw?|tmr)(?:\\s+(morning|afternoon|evening|night))?\\b`, (m) => {
    const word = m[1].toLowerCase(), part = (word === "tonight" ? "evening" : m[2] || "").toLowerCase();
    date = word === "today" || word === "tonight" ? today : shiftDay(today, 1);
    if (part) { time = part === "morning" ? "09:00" : part === "afternoon" ? "14:00" : "19:00"; loose = true; }
  });
  if (!date && !exact) take(`${LEAD}\\bnext\\s+(week|${DAYS.join("|")}|${DAY})\\b`, (m) => {
    if (m[1].toLowerCase() === "week") { date = shiftDay(today, 7); return; }
    date = weekday(m[1], true);
  });
  if (!date && !exact) take(`${LEAD}\\b(?:this|the)\\s+weekend\\b`, () => { date = [0, 6].includes(now.getDay()) ? today : weekday("sat"); });
  // Full names stand alone; short ones ("sat", "sun", "wed") are also words, so they need a lead-in.
  if (!date && !exact) take(`${LEAD}\\b(${DAYS.join("|")})\\b`, (m) => { date = weekday(m[1]); });
  if (!date && !exact) take(`\\b(?:due|by|on|this|before)\\s+(${DAY})\\b`, (m) => { date = weekday(m[1]); });
  // Or a time right after, or the end of the sentence: "dinner sat 7pm".
  if (!date && !exact) take(`\\b(${DAY})(?=\\s+(?:at\\s+)?\\d{1,2}(?::\\d\\d)?\\s*[ap]\\.?m\\b|\\s*$)`, (m) => { date = weekday(m[1]); });
  if (!date && !exact) take(`\\b(?:due|by|on|before)\\s+the\\s+(\\d{1,2})(?:st|nd|rd|th)\\b`, (m) => {
    const day = Number(m[1]);
    for (let i = 0; i < 3; i++) {
      const at = new Date(now.getFullYear(), now.getMonth() + i, day, 12);
      if (at.getDate() === day && getLocalDateString(at) >= today) { date = getLocalDateString(at); return; }
    }
    return false;
  });
  const monthDay = (month: number, day: number, year?: number) => {
    const y = year ? (year < 100 ? 2000 + year : year) : now.getFullYear(), at = (n: number) => `${n}-${pad(month)}-${pad(day)}`;
    const real = new Date(Date.UTC(y, month - 1, day));
    if (month < 1 || month > 12 || real.getUTCMonth() !== month - 1) return false;
    date = !year && at(y) < today ? at(y + 1) : at(y);
  };
  if (!date && !exact) take(`${LEAD}\\b(${MONTH})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(20\\d\\d))?\\b(?!:)`, (m) => monthDay(MONTHS.indexOf(m[1].slice(0, 3).toLowerCase()) + 1, Number(m[2]), m[3] ? Number(m[3]) : undefined));
  if (!date && !exact) take(`\\b(?:due|by|on|before)\\s+(\\d{1,2})/(\\d{1,2})(?:/(\\d{2}|\\d{4}))?\\b`, (m) => monthDay(Number(m[1]), Number(m[2]), m[3] ? Number(m[3]) : undefined));

  if (!exact) {
    const setTime = (h: number, mi: number) => { time = `${pad(h)}:${pad(mi)}`; loose = false; };
    let found = false;
    take(`${LEAD}\\b(1[0-2]|0?[1-9])(?::([0-5]\\d))?\\s*([ap])\\.?m\\b\\.?`, (m) => { setTime((Number(m[1]) % 12) + (m[3].toLowerCase() === "p" ? 12 : 0), Number(m[2] || 0)); found = true; });
    if (!found) take(`(?:\\b(?:at|by|before|until)\\s+(noon|midnight)\\b|\\b(noon|midnight)\\s*$)`, (m) => { if ((m[1] || m[2]).toLowerCase() === "noon") setTime(12, 0); else setTime(23, 59); found = true; });
    // "at 5" or "by 17:30". With no am or pm, small numbers mean the afternoon, and so does a morning hour already gone.
    if (!found) take(`\\b(?:at|by|before)\\s+([01]?\\d|2[0-3])(?::([0-5]\\d))?\\b(?!\\s*(?:%|/|-|\\d|(?:st|nd|rd|th|points?|pages?|people|problems?|questions?|minutes?|mins?|hours?|days?|weeks?|[a-z]{3,}s)\\b))`, (m) => {
      let h = Number(m[1]);
      const mi = Number(m[2] || 0), evening = loose && time === "19:00";
      if (h === 0 && !m[2]) return false;
      if (h >= 1 && h <= 11 && m[1].length === 1 && (h <= 6 || evening || ((!date || date === today) && h * 60 + mi <= minuteNow))) h += 12;
      setTime(h, mi);
    });
  }

  if (exact) { date = getLocalDateString(exact); time = `${pad(exact.getHours())}:${pad(exact.getMinutes())}`; }
  // A time with no day means the next time the clock says it.
  else if (time && !date) date = Number(time.slice(0, 2)) * 60 + Number(time.slice(3)) > minuteNow ? today : shiftDay(today, 1);

  const title = tidy(asked ? text.replace(/^\s*(?:to|about|that)\s+/i, "") : text) || tidy(input);
  if (asked) {
    // No time given: this evening if there's still a day left, otherwise in the morning.
    const day = date || (minuteNow < 17 * 60 ? today : shiftDay(today, 1));
    const at = time || (day === today ? (minuteNow < 17 * 60 ? "18:00" : `${pad(Math.min(23, now.getHours() + 1))}:00`) : "09:00");
    return { title, dueDate: day, remindAt: `${day}T${at}` };
  }
  // "Check the oven in 20 min" is a reminder even without the word.
  if (exact && !due) return { title, dueDate: date, remindAt: `${date}T${time}` };
  return { title, ...(date ? { dueDate: date } : {}), ...(date && time && !loose ? { dueTime: time } : {}) };

  function weekday(word: string, next = false): string {
    const index = DAYS.findIndex((d) => d.startsWith(word.toLowerCase().slice(0, 3))), day = now.getDay(), ahead = (index - day + 7) % 7 || 7;
    // "Next Friday" on a Monday is the one after this week's.
    return shiftDay(today, next && index !== 0 && ahead < 7 && day !== 0 && day + ahead <= 6 ? ahead + 7 : ahead);
  }
}
function tidy(text: string): string {
  const clean = text.replace(/\s+/g, " ").replace(/\s+([,.!?])/g, "$1").replace(/^[\s,.:;-]+|[\s,:;-]+$/g, "").replace(/\s+(?:by|on|at|due|before|for)$/i, "").trim();
  return clean ? clean[0].toUpperCase() + clean.slice(1) : "";
}
