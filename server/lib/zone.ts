import { AsyncLocalStorage } from "node:async_hooks";
import { setClockZone } from "../../src/utils/habitStreaks";

/**
 * The server's own clock is UTC, so in the evening it is already tomorrow there. Work done for a user runs inside
 * their time zone: "today", planning and due dates then mean their day. Kept per request, so accounts never mix.
 */
const zones = new AsyncLocalStorage<string>();
setClockZone(() => zones.getStore());
export const inZone = <T>(zone: string | undefined, work: () => T): T => (zone ? zones.run(zone, work) : work());
