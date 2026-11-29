// One status LED in front of a seat's state word (gh#200): blue breathing while it works, blue
// blinking when it needs you, yellow idle, solid red stuck, solid green when only the merge is left,
// a hollow grey ring when not running, an empty slot before any session. Always the same width, so a
// card never shifts when it changes. The word beside it is the label; the dot is aria-hidden.
// ready: its PR waits only on the final merge (prReady). CSS: .sdot in globals.css.
import { dotOf, type Dot, type SeatState } from "@v2/lib/status-dot";

export function StatusDot({ state, stuck, ready, dot }: { state?: SeatState | null; stuck?: string | boolean | null; ready?: boolean; dot?: Dot }) {
  return <span className={`sdot ${dot ?? dotOf(state, stuck, ready)}`} aria-hidden="true" />;
}
