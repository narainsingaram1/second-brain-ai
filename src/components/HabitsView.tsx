import React, { useState } from "react";
import { Check, ChevronDown, ChevronLeft, ChevronRight, Flame, Pencil, Plus, Trash2 } from "lucide-react";
import { Habit } from "../types";
import { getLocalDateString } from "../utils/habitStreaks";
import { addDays, daysEnding, habitDay, habitRate, habitsByPart, habitsToday } from "../utils/habitBoard";
import { PageHeading } from "./workspace/PageHeading";
import "../habits.css";

interface HabitsViewProps {
  habits: Habit[];
  onToggleHabit: (habitId: string, dateStr?: string) => void;
  onAddHabit: () => void;
  onEditHabit: (habit: Habit) => void;
  onDeleteHabit: (habitId: string) => void;
}

/** Two weeks fit on a wide page; narrow ones show the later seven days (habits.css). */
const SHOWN = 14, HISTORY_WEEKS = 26;
const DOMAINS: Record<string, string> = { health: "Health", career: "Career", mindset: "Mindset", learning: "Learning", ai: "AI" };
const dateOf = (date: string) => new Date(`${date}T12:00:00`);
const label = (date: string, options: Intl.DateTimeFormatOptions) => dateOf(date).toLocaleDateString("en-US", options);
const days = (n: number) => `${n} ${n === 1 ? "day" : "days"}`;
const percent = ({ done, of }: { done: number; of: number }) => (of ? `${Math.round((done / of) * 100)}%` : "–");

export const HabitsView: React.FC<HabitsViewProps> = ({ habits, onToggleHabit, onAddHabit, onEditHabit, onDeleteHabit }) => {
  const today = getLocalDateString();
  const [weeksBack, setWeeksBack] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);

  const shown = daysEnding(addDays(today, -7 * weeksBack), SHOWN);
  const parts = habitsByPart(habits, today);
  const { done, due } = habitsToday(habits, today);
  const week = habits.map(h => habitRate(h, today, 7)).reduce((a, b) => ({ done: a.done + b.done, of: a.of + b.of }), { done: 0, of: 0 });
  const longest = habits.reduce<Habit | undefined>((best, h) => (h.streak > (best?.streak || 0) ? h : best), undefined);

  return (
    <div className="hb">
      <PageHeading title="Habits" description={label(today, { weekday: "long", month: "long", day: "numeric" })}>
        <button className="workspace-primary" onClick={onAddHabit}><Plus size={16} strokeWidth={1.65} />New habit</button>
      </PageHeading>

      {!habits.length ? (
        <div className="hb-empty">
          <Flame size={20} strokeWidth={1.65} aria-hidden="true" />
          <h2>Nothing to keep up yet</h2>
          <p>Pick one small thing to do every day. Each day you do it adds a link to its chain</p>
          <button type="button" className="hb-empty-add" onClick={onAddHabit}>Add your first habit</button>
        </div>
      ) : (
        <>
          <section className="hb-today" aria-label="Today">
            <p className="hb-count">
              {due === 0 ? <strong>Day off</strong> : done === due ? <strong>All done today</strong> : <><strong>{done} of {due}</strong> done today</>}
            </p>
            <dl className="hb-facts">
              <div><dt>Last 7 days</dt><dd>{percent(week)}</dd></div>
              <div><dt>Longest streak now</dt><dd title={longest?.name}>{longest ? days(longest.streak) : "None yet"}</dd></div>
            </dl>
            {due > 0 && (
              <div className="hb-progress" aria-hidden="true">
                {parts.filter(p => p.id !== "off").flatMap(p => p.habits).map(h => <span key={h.id} className={h.history[today] ? "is-done" : ""} />)}
              </div>
            )}
          </section>

          <section className="hb-board" aria-label="Your habits">
            <div className="hb-row hb-head">
              <div className="hb-range">
                <button type="button" className="icon-control" onClick={() => setWeeksBack(n => n + 1)} aria-label="Earlier days"><ChevronLeft size={16} strokeWidth={1.65} /></button>
                <button type="button" className="icon-control" onClick={() => setWeeksBack(n => Math.max(0, n - 1))} disabled={!weeksBack} aria-label="Later days"><ChevronRight size={16} strokeWidth={1.65} /></button>
                <span>{label(shown[SHOWN - 1], { month: "long" })}</span>
                {weeksBack > 0 && <button type="button" className="hb-back" onClick={() => setWeeksBack(0)}>Back to today</button>}
              </div>
              <div className="hb-days" aria-hidden="true">
                {shown.map(date => (
                  <span key={date} className={`hb-date${date === today ? " is-today" : ""}`}>
                    <small>{label(date, { weekday: "narrow" })}</small>{dateOf(date).getDate()}
                  </span>
                ))}
              </div>
              <span className="hb-streak-head">Streak</span>
            </div>

            {parts.map(part => (
              <div key={part.id} className="hb-part">
                <h2>{part.label}</h2>
                {part.habits.map(habit => (
                  <HabitRow key={habit.id} habit={habit} today={today} shown={shown} off={part.id === "off"}
                    open={openId === habit.id} onOpen={() => setOpenId(id => (id === habit.id ? null : habit.id))}
                    onToggle={date => onToggleHabit(habit.id, date)} onEdit={() => onEditHabit(habit)} onDelete={() => onDeleteHabit(habit.id)} />
                ))}
              </div>
            ))}
          </section>
        </>
      )}
    </div>
  );
};

function HabitRow({ habit, today, shown, off, open, onOpen, onToggle, onEdit, onDelete }: {
  habit: Habit; today: string; shown: string[]; off: boolean; open: boolean;
  onOpen: () => void; onToggle: (date: string) => void; onEdit: () => void; onDelete: () => void;
}) {
  const doneToday = !!habit.history[today];
  const meta = [habit.domain && DOMAINS[habit.domain], habit.minutes && `${habit.minutes} min`,
    habit.frequency === "weekdays" ? "Weekdays" : habit.frequency === "weekends" ? "Weekends" : ""].filter(Boolean).join(" · ");
  const detailId = `habit-${habit.id}-history`;
  return (
    <article data-record-id={habit.id} className={`hb-item${doneToday ? " is-done" : ""}${off ? " is-off" : ""}${open ? " is-open" : ""}`}>
      <div className="hb-row">
        <button type="button" className="hb-check" aria-pressed={doneToday} aria-label={`${habit.name}, done today`} onClick={() => onToggle(today)}>
          <Check size={16} strokeWidth={2.5} aria-hidden="true" />
        </button>
        <button type="button" className="hb-name" aria-expanded={open} aria-controls={detailId} onClick={onOpen}>
          <strong title={habit.name}>{habit.name}</strong>
          {meta && <small>{meta}</small>}
        </button>
        <div className="hb-days">
          {shown.map(date => {
            const day = habitDay(habit, date);
            const state = [day.done ? "is-done" : day.due ? "" : "is-rest", day.before && "is-before", day.after && "is-after", date === today && "is-today"].filter(Boolean).join(" ");
            const when = label(date, { weekday: "long", month: "long", day: "numeric" });
            return (
              <button key={date} type="button" className={`hb-day ${state}`} aria-pressed={day.done} title={when}
                aria-label={`${habit.name}, ${when}${day.due ? "" : ", day off"}`} onClick={() => onToggle(date)}>
                <small aria-hidden="true">{label(date, { weekday: "narrow" })} {dateOf(date).getDate()}</small>
                <i aria-hidden="true" />
              </button>
            );
          })}
        </div>
        <button type="button" className={`hb-streak${habit.streak ? " is-alive" : ""}`} onClick={onOpen} tabIndex={-1} aria-label={`Streak ${days(habit.streak)}, show history`}>
          <span>{habit.streak}</span>
          <ChevronDown size={15} strokeWidth={1.65} aria-hidden="true" />
        </button>
      </div>
      {open && <HabitHistory id={detailId} habit={habit} today={today} onEdit={onEdit} onDelete={onDelete} />}
    </article>
  );
}

function HabitHistory({ id, habit, today, onEdit, onDelete }: { id: string; habit: Habit; today: string; onEdit: () => void; onDelete: () => void }) {
  const sinceMonday = (dateOf(today).getDay() + 6) % 7;
  const history = daysEnding(today, (HISTORY_WEEKS - 1) * 7 + sinceMonday + 1);
  const total = Object.values(habit.history).filter(Boolean).length;
  const month = habitRate(habit, today, 30);
  return (
    <div id={id} className="hb-history">
      {habit.description && <p className="hb-cue">{habit.description}</p>}
      <dl className="hb-facts">
        <div><dt>Best streak</dt><dd>{days(habit.bestStreak)}</dd></div>
        <div><dt>Last 30 days</dt><dd>{percent(month)}</dd></div>
        <div><dt>Times done</dt><dd>{total}</dd></div>
      </dl>
      <div className="hb-map" role="img" aria-label={`Last six months: done on ${history.filter(d => habit.history[d]).length} days`}>
        {history.map((date, i) => (
          <i key={date} className={habit.history[date] ? "is-done" : ""} title={`${label(date, { month: "short", day: "numeric" })}${habit.history[date] ? ", done" : ""}`}>
            {/* A month's name sits over the first full week it starts. */}
            {i % 7 === 0 && dateOf(date).getDate() <= 7 && <small>{label(date, { month: "short" })}</small>}
          </i>
        ))}
      </div>
      <div className="hb-actions">
        <button type="button" onClick={onEdit} aria-label={`Edit ${habit.name}`}><Pencil size={15} strokeWidth={1.65} aria-hidden="true" />Edit</button>
        <button type="button" className="is-danger" onClick={onDelete} aria-label={`Delete ${habit.name}`}><Trash2 size={15} strokeWidth={1.65} aria-hidden="true" />Delete</button>
      </div>
    </div>
  );
}
