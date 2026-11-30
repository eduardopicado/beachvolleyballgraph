import { describe, expect, it } from 'vitest';
import { NO_SLOT, nextSlot, selectedOf, slotFrom, type Slot } from './cardSlot';

const card: Slot = { kind: 'card', player: 1 };
const picking: Slot = { kind: 'path', player: 1, to: null };
const shown: Slot = { kind: 'path', player: 1, to: 2 };

describe('the card slot', () => {
  it('reads a URL into a slot, and a path needs a player', () => {
    expect(slotFrom(null, null)).toEqual(NO_SLOT);
    expect(slotFrom(1, null)).toEqual(card);
    expect(slotFrom(1, 2)).toEqual(shown);
    // `?path=2` with no player was "panel open, nobody selected": hidden, and
    // waiting to reappear on the next tap.
    expect(slotFrom(null, 2)).toEqual(NO_SLOT);
  });

  it('opens a card on a selection', () => {
    expect(nextSlot(NO_SLOT, { type: 'select', player: 1 })).toEqual(card);
    expect(nextSlot(card, { type: 'select', player: 3 })).toEqual({ kind: 'card', player: 3 });
  });

  it('drops the path with the player, from either state of the panel', () => {
    // The bug: an empty tap cleared the player and left the panel set up.
    for (const from of [picking, shown]) {
      const after = nextSlot(from, { type: 'select', player: null });
      expect(after).toEqual(NO_SLOT);
      // ...so the next player tapped gets their card, not the old path.
      expect(nextSlot(after, { type: 'select', player: 3 })).toEqual({ kind: 'card', player: 3 });
    }
  });

  it('moves the near end of an open path, keeping the far end', () => {
    expect(nextSlot(shown, { type: 'select', player: 3 })).toEqual({ kind: 'path', player: 3, to: 2 });
  });

  it('opens, picks and closes a path', () => {
    expect(nextSlot(card, { type: 'findPath' })).toEqual(picking);
    expect(nextSlot(picking, { type: 'pick', to: 2 })).toEqual(shown);
    expect(nextSlot(shown, { type: 'pick', to: null })).toEqual(picking);
    expect(nextSlot(shown, { type: 'closePath' })).toEqual(card);
    expect(nextSlot(shown, { type: 'openCard', player: 2 })).toEqual({ kind: 'card', player: 2 });
  });

  it('ignores path events where there is no path to act on', () => {
    expect(nextSlot(NO_SLOT, { type: 'findPath' })).toEqual(NO_SLOT);
    expect(nextSlot(card, { type: 'pick', to: 2 })).toEqual(card);
    expect(nextSlot(card, { type: 'closePath' })).toEqual(card);
    expect(nextSlot(NO_SLOT, { type: 'closePath' })).toEqual(NO_SLOT);
  });

  it('names the selected player in every state that has one', () => {
    expect([NO_SLOT, card, picking, shown].map(selectedOf)).toEqual([null, 1, 1, 1]);
  });
});
