/**
 * Rewrites a line of text the way a person would say it, so the voice doesn't read "Dec 1" as "deck one" or
 * "2:00 PM – 2:45 PM" symbol by symbol. Applied to each spoken line (and its subtitle) just before it's voiced.
 */

const MONTHS: Record<string, string> = {
  jan: "January", feb: "February", mar: "March", apr: "April", jun: "June", jul: "July", aug: "August",
  sep: "September", sept: "September", oct: "October", nov: "November", dec: "December",
};
const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September",
  "October", "November", "December"];
const DAYS: Record<string, string> = {
  mon: "Monday", tue: "Tuesday", tues: "Tuesday", wed: "Wednesday", thu: "Thursday", thur: "Thursday",
  thurs: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday",
};
const ORDINALS = ["", "first", "second", "third", "fourth", "fifth", "sixth", "seventh", "eighth", "ninth", "tenth",
  "eleventh", "twelfth", "thirteenth", "fourteenth", "fifteenth", "sixteenth", "seventeenth", "eighteenth",
  "nineteenth", "twentieth", "twenty-first", "twenty-second", "twenty-third", "twenty-fourth", "twenty-fifth",
  "twenty-sixth", "twenty-seventh", "twenty-eighth", "twenty-ninth", "thirtieth", "thirty-first"];

const MONTH_WORD = "(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)";

function fullMonth(word: string): string {
  const key = word.replace(/\.$/, "").toLowerCase();
  return MONTHS[key] || MONTH_NAMES.find((m) => m.toLowerCase() === key) || word;
}

/** "2:00 PM" -> "2 PM", "14:30" -> "2:30 PM", "9:05 am" -> "9:05 AM". */
function spokenTime(h: number, m: number, suffix?: string): string {
  let hour = h;
  let period = suffix ? suffix.replace(/\./g, "").toUpperCase() : "";
  if (!period) {
    if (h === 0) { hour = 12; period = "AM"; }
    else if (h === 12) period = "PM";
    else if (h > 12) { hour = h - 12; period = "PM"; }
    else return m ? `${h}:${String(m).padStart(2, "0")}` : `${h} o'clock`;
  }
  if (h === 12 && m === 0 && period === "PM") return "noon";
  if (h === 0 && m === 0 && !suffix) return "midnight";
  return m ? `${hour}:${String(m).padStart(2, "0")} ${period}` : `${hour} ${period}`;
}

export function speakable(input: string, now: Date = new Date()): string {
  let text = input;

  // Emoji and decorative symbols aren't spoken.
  text = text.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, "");

  // ISO dates: 2026-12-05 -> December fifth (with the year only when it isn't this year).
  text = text.replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (all, y, mo, d) => {
    const month = MONTH_NAMES[Number(mo) - 1];
    const day = ORDINALS[Number(d)];
    if (!month || !day) return all;
    return Number(y) === now.getFullYear() ? `${month} ${day}` : `${month} ${day}, ${y}`;
  });

  // Slash dates: "12/2/2026" -> "December second, 2026"; "Dec/2" -> "December second"; "on 12/2" -> "on December
  // second". A bare "12/2" with nothing date-like around it is left for the counts rule below ("2 of 5").
  const slashDate = (mo: string, d: string, y?: string) => {
    const month = MONTH_NAMES[Number(mo) - 1];
    const day = ORDINALS[Number(d)];
    if (!month || !day) return null;
    const year = y ? (y.length === 2 ? 2000 + Number(y) : Number(y)) : now.getFullYear();
    return year === now.getFullYear() ? `${month} ${day}` : `${month} ${day}, ${year}`;
  };
  text = text.replace(/\b(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b/g, (all, mo, d, y) => slashDate(mo, d, y) ?? all);
  text = text.replace(new RegExp(`\\b(${MONTH_WORD})\\.?\\s*\\/\\s*(\\d{1,2})\\b`, "g"),
    (all, m: string, d: string) => (ORDINALS[Number(d)] ? `${fullMonth(m)} ${ORDINALS[Number(d)]}` : all));
  // "12/2 to 12/5", "12/2-12/5": both ends of a date range.
  text = text.replace(/\b(\d{1,2})\/(\d{1,2})\s*(?:[–—-]|to)\s*(\d{1,2})\/(\d{1,2})\b/g, (all, m1, d1, m2, d2) => {
    const a = slashDate(m1, d1); const b = slashDate(m2, d2);
    return a && b ? `${a} to ${b}` : all;
  });
  text = text.replace(
    /\b(on|by|due|from|until|till|before|after|since|starting|through|thru|(?:Mon|Tues?|Wed|Thu(?:rs?)?|Fri|Sat|Sun)[a-z]*,?)\s+(\d{1,2})\/(\d{1,2})\b(?!\/)/gi,
    (all, lead: string, mo, d) => { const said = slashDate(mo, d); return said ? `${lead} ${said}` : all; });
  // Any other "3/5" is a count: "3 of 5".
  text = text.replace(/\b(\d+)\s*\/\s*(\d+)\b/g, "$1 of $2");

  // Weekday abbreviations next to a date or comma: "Tue, Dec 1" -> "Tuesday, December first".
  text = text.replace(/\b(Mon|Tues?|Wed|Thu(?:rs?)?|Fri|Sat|Sun)\.?(?=,|\s+(?:\d|the\b|[A-Z][a-z]{2}))/g,
    (all, d: string) => DAYS[d.toLowerCase()] || all);

  // "Dec 1", "Dec. 1st", "December 1" -> "December first". Day before month too: "1 Dec" -> "December first".
  text = text.replace(new RegExp(`\\b(${MONTH_WORD})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?!:\\d)`, "g"),
    (all, m: string, d: string) => (ORDINALS[Number(d)] ? `${fullMonth(m)} ${ORDINALS[Number(d)]}` : all));
  text = text.replace(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTH_WORD})\\b\\.?`, "g"),
    (all, d: string, m: string) => (ORDINALS[Number(d)] ? `${fullMonth(m)} ${ORDINALS[Number(d)]}` : all));
  // A bare month abbreviation before a year or at a word boundary: "Dec 2026" -> "December 2026".
  text = text.replace(/\b(Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)\.?(?=\s+\d{4}\b)/g, (_, m: string) => fullMonth(m));

  // Weekday ranges: "Mon-Fri" -> "Monday to Friday".
  text = text.replace(/\b(Mon|Tues?|Wed|Thu(?:rs?)?|Fri|Sat|Sun)\s*[\u2013\u2014-]\s*(Mon|Tues?|Wed|Thu(?:rs?)?|Fri|Sat|Sun)\b/g,
    (_, a: string, b: string) => `${DAYS[a.toLowerCase()] || a} to ${DAYS[b.toLowerCase()] || b}`);

  // Times: "2:00 PM" -> "2 PM", "14:30" -> "2:30 PM", "9am" -> "9 AM". A sentence's final period stays.
  const ampm = "([ap]\\.m\\.(?=\\s+[a-z]|[,;])|[ap]\\.m(?=\\.)|[ap]m\\b)";
  text = text.replace(new RegExp(`\\b(\\d{1,2}):(\\d{2})\\s*${ampm}`, "gi"), (_, h, m, s) => spokenTime(Number(h), Number(m), s));
  text = text.replace(new RegExp(`\\b(\\d{1,2})\\s*${ampm}`, "gi"), (_, h, s) => spokenTime(Number(h), 0, s));
  text = text.replace(/\b([01]?\d|2[0-3]):([0-5]\d)\b(?!\s*[AP]M)/g, (_, h, m) => spokenTime(Number(h), Number(m)));

  // Ranges: "2 PM – 2:45 PM", "2–3 PM", "Mon-Fri" -> "to".
  text = text.replace(/(\d|AM|PM|noon|midnight|day)\s*[–—-]\s*(?=\d|noon|midnight|[A-Z][a-z]+day\b)/g, "$1 to ");

  // Counts and asides in parentheses: "Events today (2):" -> "Events today:", "(Hub Discovery)" -> ", Hub Discovery,".
  text = text.replace(/\s*\(\d+\)/g, "");
  text = text.replace(/\s*\(([^()]{1,80})\)/g, ", $1,");

  // Common symbols and shorthand.
  text = text
    .replace(/\s*&\s*/g, " and ")
    .replace(/\bw\/o\b/gi, "without")
    .replace(/\bw\//gi, "with ")
    .replace(/\bvs\.?(?=\s)/gi, "versus")
    .replace(/\be\.g\.,?/gi, "for example,")
    .replace(/\bi\.e\.,?/gi, "that is,")
    .replace(/\betc\.(?=\s+[a-z])/g, "and so on")
    .replace(/\betc\./g, "and so on.")
    .replace(/\bapprox\.?(?=\s)/gi, "about")
    .replace(/(\d)\s*%/g, "$1 percent")
    .replace(/\b(\d+)\s*hrs?\b/gi, (_, n) => `${n} ${n === "1" ? "hour" : "hours"}`)
    .replace(/\b(\d+)\s*mins?\b/gi, (_, n) => `${n} ${n === "1" ? "minute" : "minutes"}`)
    .replace(/\s*\/\s*(?=[a-z])/gi, " or ")
    .replace(/\s*\/\s*/g, " ")
    .replace(/\s*[–—]\s*/g, ", ")
    .replace(/\s+-\s+/g, ", ")
    .replace(/[|•·]/g, ", ");

  // A colon introducing the rest of a spoken line reads better as a pause.
  text = text.replace(/:\s+/g, ", ");

  // Tidy punctuation left behind.
  return text
    .replace(/\s+([,.!?;])/g, "$1")
    .replace(/,\s*,+/g, ",")
    .replace(/,([.!?])/g, "$1")
    .replace(/^[,\s]+/, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}
