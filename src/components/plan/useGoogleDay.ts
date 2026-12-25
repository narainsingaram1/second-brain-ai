import { useEffect, useState } from "react";
import { loadGoogleEvents, serverFeatures } from "../../services/serverApi";
import type { BusyTime } from "../../utils/dayPlan";

export interface GoogleDay { events: BusyTime[] | undefined; status: "loading" | "ready" | "off" | "failed" }
/** Google Calendar on one day. `events` is undefined until it is known, so a plan is never made around a guess. */
export function useGoogleDay(date: string, active: boolean): GoogleDay {
  const [day, setDay] = useState<GoogleDay & { date: string }>({ date: "", events: undefined, status: "loading" });
  useEffect(() => {
    if (!active) return;
    let live = true;
    const load = async () => {
      let next: GoogleDay;
      try {
        if (navigator.onLine === false) throw new Error("Offline");
        const google = (await serverFeatures()).google;
        next = google ? { events: await loadGoogleEvents(date, date), status: "ready" } : { events: [], status: "off" };
      } catch { next = { events: undefined, status: "failed" }; }
      if (live) setDay({ ...next, date });
    };
    void load();
    return () => { live = false; };
  }, [date, active]);
  return day.date === date ? day : { events: undefined, status: "loading" };
}
