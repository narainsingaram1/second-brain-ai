import type { AIMessage, FileAttachment } from "../types";
import type { OpenRouterTool } from "./openrouter";

/**
 * Tools for areas most messages never touch are sent only when the conversation is about them. Every tool not
 * listed here is always sent, so a new tool is available everywhere unless it is added to an area.
 *
 * The chosen areas come from the whole conversation, not just the newest message, so within a conversation the
 * tool list only grows. The tool list sits at the very front of the cached prompt prefix, and a list that changed
 * from turn to turn would make every turn re-read the full prompt.
 */
export const TOOL_AREAS = {
  career: ["create_tracker_item", "update_tracker_item", "delete_tracker_item", "log_practice", "list_resume_versions"],
  study: ["create_course", "update_course", "delete_course", "set_course_grading", "record_grade", "create_flashcard_deck",
    "update_flashcard_deck", "delete_flashcard_deck", "create_quiz", "update_quiz", "delete_quiz",
    "review_queue", "create_note_cards", "update_note_cards", "delete_note_cards", "review_cards",
    "weak_spots", "create_note_explanation", "record_note_practice", "week_digest", "create_weekly_synthesis"],
  health: ["health_summary", "body_summary", "nutrition_summary", "search_foods", "log_health_day", "update_health_day", "delete_health_day", "update_health_profile", "training_summary", "search_exercises",
    "log_workout", "update_workout", "delete_workout", "create_workout_plan", "update_workout_plan", "delete_workout_plan",
    "log_progress_photo", "update_progress_photo", "delete_progress_photo",
    "log_food", "update_food_log", "delete_food_log", "create_custom_food", "update_custom_food", "delete_custom_food"],
  organize: ["create_workspace", "update_workspace", "delete_workspace", "create_section", "rename_section", "delete_section",
    "rename_subsection", "delete_subsection", "create_note_folder", "update_note_folder", "delete_note_folder", "suggest_note_filing", "list_deleted", "restore_deleted", "note_versions", "restore_note_version"],
  plan: ["whats_slipping", "put_off_slipping", "update_reminder_settings", "plan_day", "save_day_plan", "update_planning_settings", "email_suggestions", "update_email_suggestions"],
  patterns: ["life_patterns", "log_check_in", "update_check_in", "delete_check_in", "create_experiment", "update_experiment", "delete_experiment", "hide_pattern"],
  routines: ["create_routine", "update_routine", "delete_routine"],
} as const;
export type ToolArea = keyof typeof TOOL_AREAS;
export const AREA_NAMES = Object.keys(TOOL_AREAS) as ToolArea[];

const AREA_OF = new Map<string, ToolArea>(AREA_NAMES.flatMap(area => TOOL_AREAS[area].map(name => [name, area] as const)));
export const toolArea = (name: string): ToolArea | undefined => AREA_OF.get(name);

/** Words that mean a message is about an area. Generous on purpose: an extra area costs a little, a missing one a round. */
const AREA_WORDS: Record<ToolArea, RegExp> = {
  career: /\b(appl(y|ied|ying|ication|ications)|jobs?|intern(s|ship|ships)?|recruit\w*|interview\w*|offers?|r[eé]sum[eé]s?|cv|cover letter|leetcode|neetcode|hackerrank|practice problems?|coding problems?|solved|career|tracker|onsite|online assessment|oa|referral|rejected|rejection|hiring|company|companies)\b/i,
  study: /\b(courses?|class(es)?|lectures?|syllabus|exams?|midterms?|finals?|quiz(zes)?|flash ?cards?|decks?|study|studying|learn(ing|ed)?|explain(ed)? (it|this|that)? ?back|weak(ness\w*| spots?| points?| areas?)|struggl\w*|synthes\w*|memori[sz]e|remember|recall|test me|quizz\w*|practi[cs]\w*|review(s|ing)?|grades?|grading|gpa|homework|hw|professor|prof|semester|scored?|got \d+)\b/i,
  health: /\b(sleep|slept|asleep|naps?|steps|workouts?|exercis\w*|running|ran|gym|lift\w*|heart rate|hrv|bench\w*|squat\w*|deadlift\w*|\d+ ?reps|\d+ ?x ?\d+|sets? of \d+|(push|pull|leg|arm|chest|back) day|ppl|(training|workout) (split|plan|log)|cardio|muscles?|bulk\w*|cut(ting)?|recomp\w*|plateau\w*|personal records?|1rm|one rep max|dumbbells?|barbells?|pull-?ups?|push-?ups?|resting hr|recovery|recovered|weigh\w*|health|tired|exhausted|vo2|calories|kcal|apple (watch|health)|training|strain|progress photos?|physique|body ?fat|measurements?|waist|chest|bicep|thigh|hip|lean mass|scale|weigh-?ins?|before and after|nutrition|macros?|protein|carbs?|carbohydrates?|fats?|fiber|sodium|sugar|vitamins?|minerals?|breakfast|lunch|dinner|snacks?|ate|eat(ing)?|foods?|meals?|diet|tdee)\b/i,
  organize: /\b(workspaces?|sections?|subsections?|folders?|delet\w+|restor\w+|undo|bring back|recover|trash|(older|earlier|previous) versions?|version history|file (it|this|these|them|my)|filing|tag(s|ged|ging)?|rename|reorgani[sz]e|organi[sz]e|categor(y|ies))\b/i,
  plan: /\b(remind(er|ers)?|forg[eo]t(ting|ten)?|slip(s|ped|ping)?|catch(ing)? (me |my)?(self )?up|caught up|miss(ed|ing)?|on track|up to date|notif\w*|follow.?ups?|e-?mails?|inbox|gmail|plan(s|ned|ning)?|re-?plan|schedul\w*|my (day|morning|afternoon|evening)|free (time|slot)|busy|fit in|time (for|to)|time.?block\w*|what should i|what now|overwhelmed|behind|running late|prioriti\w*|focus)\b/i,
  patterns: /\b(patterns?|correlat\w*|affect(s|ed|ing)?|impact(s|ed|ing)?|influenc\w*|makes? me|help(s|ing)? me (sleep|focus|feel|concentrate)|why (am|do|can'?t|don'?t|was|did) i|experiments?|test (if|whether)|check(ing|ed)?.?in|moods?|energy|energi[sz]ed|focus(ed|ing)?|stress\w*|anxious|tired|exhausted|drained|burn(ed|t)? ?out|productiv\w*|feel(ing|s)?|felt|caffeine|coffee|alcohol|drank|insights?|trends?|habits?)\b/i,
  routines: /\b(routines?|automat\w*|recurring|daily|weekly|monthly|every (day|morning|evening|night|week|month|weekday|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|each (day|morning|week)|on a schedule|schedule[ds]? (it|this)|remind me every)\b/i,
};
/** A course code such as "CS 2110" or "MATH1552". Case matters, so "in 2026" is not one. */
const COURSE_CODE = /\b[A-Z]{2,4} ?\d{3,4}\b/;
/** Record types whose earlier mention in the conversation means its area is in play ("mark it rejected"). */
const AREA_OF_RECORD: Record<string, ToolArea> = { tracker: "career", course: "study", document: "study", deck: "study", quiz: "study", health: "health", workout: "health", workout_plan: "health", progress_photo: "health", nutrition_log: "health", custom_food: "health", workspace: "organize", folder: "organize", section: "organize", routine: "routines", checkin: "patterns", experiment: "patterns" };

/** Areas the conversation so far, plus the newest message and any attached files, is about. Images may hold anything, so they open every area. */
export function conversationAreas(prompt: string, history: AIMessage[], hasImages = false, files: FileAttachment[] = []): Set<ToolArea> {
  if (hasImages || history.some(m => m.role === "user" && m.attachments?.length)) return new Set(AREA_NAMES);
  const areas = new Set<ToolArea>();
  const fileTexts = (files || []).concat(history.flatMap(m => m.role === "user" && m.files?.length ? m.files : []))
    .map(f => `${f.name} ${f.text.slice(0, 4000)}`);
  const texts = [prompt, ...history.filter(m => m.role === "user").map(m => m.content), ...fileTexts];
  for (const area of AREA_NAMES) if (texts.some(text => AREA_WORDS[area].test(text))) areas.add(area);
  if (texts.some(text => COURSE_CODE.test(text))) areas.add("study");
  for (const message of history) for (const source of message.sources || []) {
    const area = AREA_OF_RECORD[source.type];
    if (area) areas.add(area);
  }
  return areas;
}

/** The tools to offer: always-sent tools plus the chosen areas', in the catalog's own fixed order. */
export function routeTools(catalog: OpenRouterTool[], areas: Set<ToolArea>): OpenRouterTool[] {
  return catalog.filter(tool => { const area = toolArea(tool.function.name); return !area || areas.has(area); });
}

const AREA_LABELS: Record<ToolArea, string> = {
  career: "career: job applications and coding practice in Career trackers, résumé versions",
  study: "study: courses, grading and grades, flashcard decks, quizzes, review questions on notes and the daily review, explaining a note back, weak spots, the weekly synthesis",
  health: "health: the health summary, nutrition tracker (logging meals, calories, macros, micronutrients, custom foods, nutrition goals), body weight and progress photos, logging and correcting health days, health targets, workouts and training plans, the exercise library",
  organize: "organize: workspaces, task sections and subsections, note folders",
  plan: "plan: plan a day around classes, events, habits and tasks, change the plan, planning settings, and things to do found in email",
  patterns: "patterns: what goes with what across their days (sleep, mood, energy, focus, stress, habits, tasks, food), the daily check-in, and experiments that test a change",
  routines: "routines: work you do on your own on a schedule (create, change, pause, delete)",
};

/** Lets the model add an area it needs that the conversation did not mention in words. */
export function useToolsTool(missing: ToolArea[]): OpenRouterTool {
  return { type: "function", function: { name: "use_tools",
    description: `Make more tools available for the rest of this conversation. Call it when you need a tool that is not in your list: ${missing.map(a => AREA_LABELS[a]).join("; ")}. The tools are usable from your next step.`,
    parameters: { type: "object", properties: { areas: { type: "array", items: { type: "string", enum: missing }, minItems: 1 } }, required: ["areas"], additionalProperties: false } } };
}
