/**
 * How runs of collapsed replies are drawn: which reply draws a run's one line, and which are
 * folded into it. Only ids here; collapse.ts reads them off the page and draws the answer.
 *
 * X's new client mounts and unmounts a run's replies one row at a time, and a row that changes
 * height above the reader moves what they are reading. So once a reply has been drawn as a line,
 * or folded into one, it stays that way for as long as it is folded, on the page or not:
 *
 * - A reply next to a run joins it, at either end. The line stays where it is and counts one more.
 * - A run met from below starts at the line already there: what turns up above it goes into that
 *   line, from the second reply on (there is no telling yet how many are coming).
 * - Two runs that turn out to touch stay two lines.
 */

/** Runs shorter than this stay as individual lines: their reasons are worth more than the room. */
const GROUP_MIN = 3;

export interface Run {
  /** The reply that draws the line. Not always the first (see above). */
  leader: string;
  /** All of its replies met so far, in reading order. */
  ids: string[];
}

/** Reply → the run it is folded into, or 'line' when it draws its own. */
const drawn = new Map<string, Run | 'line'>();
/** Replies whose run the reader opened back into individual lines. */
const opened = new Set<string>();

/** The run a reply is in, if any. */
export function runOf(id: string): Run | undefined {
  const shape = drawn.get(id);
  return shape === 'line' ? undefined : shape;
}

/** Back into individual lines, for good. */
export function openRun(run: Run) {
  for (const id of run.ids) {
    opened.add(id);
    drawn.set(id, 'line');
  }
}

/** Forgets how everything was drawn (not what the reader opened). */
export function forgetRuns() {
  drawn.clear();
}

/** Takes `ids[from..to)` out of a run. What that leaves away from the line starts over. */
function cut(run: Run, from: number, to: number) {
  const at = run.ids.indexOf(run.leader);
  const kept = at < from ? run.ids.slice(0, from) : at >= to ? run.ids.slice(to) : [];
  for (const id of run.ids) drawn.delete(id);
  if (kept.length < GROUP_MIN) return;
  run.ids = kept;
  for (const id of kept) drawn.set(id, run);
}

/** Drops the replies that aren't collapsed anymore, and splits the runs they were in. */
export function pruneRuns(isCollapsed: (id: string) => boolean) {
  for (const id of [...drawn.keys()]) {
    if (isCollapsed(id)) continue;
    const run = runOf(id);
    if (run) cut(run, run.ids.indexOf(id), run.ids.indexOf(id) + 1);
    drawn.delete(id);
  }
}

/** Something that shows has come between a run's replies: `id` is the first one below it. */
export function splitRun(id: string) {
  const run = runOf(id);
  if (run) cut(run, run.ids.indexOf(id), run.ids.indexOf(id));
}

function join(run: Run, id: string, at: number) {
  run.ids.splice(at, 0, id);
  drawn.set(id, run);
}

/**
 * Decides how the replies in one unbroken stretch of collapsed ones are drawn; `runOf` has the
 * answer after. `wasMounted` says whether a reply was already on the page last time.
 */
export function arrange(ids: string[], wasMounted: (id: string) => boolean) {
  const free = (id: string) => !drawn.has(id) && !opened.has(id);
  ids.forEach((id, i) => {
    const above = runOf(ids[i - 1] ?? '');
    if (above && free(id)) join(above, id, above.ids.indexOf(ids[i - 1] ?? '') + 1);
  });
  for (let i = ids.length - 2; i >= 0; i--) {
    const id = ids[i] ?? '';
    const below = runOf(ids[i + 1] ?? '');
    if (below && free(id)) join(below, id, below.ids.indexOf(ids[i + 1] ?? ''));
  }

  let lines: string[] = [];
  const end = () => {
    if (lines.length) arrangeLines(lines, wasMounted);
    lines = [];
  };
  for (const id of ids) {
    if (runOf(id)) end();
    else lines.push(id);
  }
  end();
}

/** The replies between two runs, none of which is in one. */
function arrangeLines(ids: string[], wasMounted: (id: string) => boolean) {
  const start = (run: Run) => {
    for (const id of run.ids) drawn.set(id, run);
  };
  if (ids.some((id) => opened.has(id))) {
    for (const id of ids) opened.add(id);
  } else {
    // Rows mounting right above a line: the reader is coming from below.
    const line = ids.findIndex((id) => drawn.has(id));
    if (line > 0 && !ids.slice(0, line).some(wasMounted)) {
      start({ leader: ids[line] ?? '', ids: ids.slice(0, line + 1) });
      return arrange(ids.slice(line), wasMounted);
    }
    // Lines that were all drawn before are left as they are, however many now touch.
    if (ids.length >= GROUP_MIN && !ids.every((id) => drawn.has(id))) {
      return start({ leader: ids[0] ?? '', ids: [...ids] });
    }
  }
  for (const id of ids) drawn.set(id, 'line');
}
