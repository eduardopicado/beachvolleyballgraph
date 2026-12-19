import { describe, expect, it } from 'vitest';
import type { LiveData } from './live';
import { ASKING, DONE, keepAsking, nextPoll, PAUSED, startPoll, WAITING, type Poll, type PollEvent } from './livePoll';

const holding = (statuses: number[]) =>
  ({ rounds: [], matches: statuses.map((status) => ({ status })) }) as unknown as LiveData;

describe('keepAsking', () => {
  //                                   live    finished (once)
  const TABLE: [string, LiveData | null, boolean, boolean][] = [
    ['no answer yet', null, true, true],
    ['a match unfinished', holding([15, 5]), true, false],
    ['every match over', holding([15, 15]), false, false],
  ];
  it.each(TABLE)('%s: live %s, finished %s', (_, held, live, finished) => {
    expect(keepAsking(held, false)).toBe(live);
    expect(keepAsking(held, true)).toBe(finished);
  });
});

describe('nextPoll', () => {
  const EVENTS: Record<string, PollEvent> = {
    'answered, more to ask': { type: 'settled', keep: true },
    'answered, nothing left': { type: 'settled', keep: false },
    'minute up, looked at': { type: 'due', hidden: false },
    'minute up, hidden': { type: 'due', hidden: true },
    'looked at again': { type: 'visible' },
  };
  //                    answered+more answered+none minute+looked minute+hidden looked again
  const TABLE: Record<string, Poll[]> = {
    asking: /*  */ [WAITING, /* */ DONE, /*   */ ASKING, /*  */ ASKING, /*  */ ASKING],
    waiting: /* */ [WAITING, /* */ WAITING, /**/ ASKING, /*  */ PAUSED, /*  */ WAITING],
    paused: /*  */ [PAUSED, /*  */ PAUSED, /* */ PAUSED, /*  */ PAUSED, /*  */ ASKING],
    done: /*    */ [DONE, /*    */ DONE, /*   */ DONE, /*    */ DONE, /*    */ DONE],
  };
  const PHASES: Record<string, Poll> = { asking: ASKING, waiting: WAITING, paused: PAUSED, done: DONE };
  const cases = Object.entries(TABLE).flatMap(([from, row]) =>
    Object.keys(EVENTS).map((event, at) => ({ from, event, to: row[at]! })),
  );

  it.each(cases)('$from, $event: $to.phase', ({ from, event, to }) => {
    expect(nextPoll(PHASES[from]!, EVENTS[event]!)).toBe(to);
  });

  it('leaves a phase as the same object when the event is not one it waits for', () => {
    // How useLive knows to do nothing, rather than ask or set a second timer.
    for (const { from, to } of cases) if (to.phase === from) expect(to).toBe(PHASES[from]);
  });

  it('starts asking, or paused in a tab nobody is looking at', () => {
    expect(startPoll(false)).toBe(ASKING);
    expect(startPoll(true)).toBe(PAUSED);
  });
});
