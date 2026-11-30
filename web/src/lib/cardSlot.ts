/**
 * What the slot beside the graph holds: nothing, a player's card, or the
 * partnership path from that player.
 *
 * This was three pieces of state in App: the selected player, whether the
 * path panel was open, and the path's far end. Three values make eight
 * combinations and only four of them mean anything, and two of the other
 * four were reachable. Tapping empty canvas cleared the selection but left
 * the panel "open" with its far end set, so the panel simply stopped being
 * drawn; the next player tapped got the old path instead of their card. Open
 * Emanuel → Ricardo, tap the canvas, tap Pedro Solberg: Pedro → Ricardo, and
 * `?player=104073&path=100997` in the address bar.
 *
 * As one value the path can only exist with a player at its near end, and
 * leaving the player leaves the path. `nextSlot` is every way the slot
 * changes; App sends it events and reads the slot back.
 */

export type Slot =
  | { kind: 'none' }
  | { kind: 'card'; player: number }
  /** `to` is null while the panel is open and the far end not yet picked. */
  | { kind: 'path'; player: number; to: number | null };

export type SlotEvent =
  /**
   * A player chosen from anywhere — the graph, the table, the search box, a
   * partner — or nobody: an empty tap, a new country, a player the loaded
   * graph does not have.
   */
  | { type: 'select'; player: number | null }
  /** The path panel's own list: open that player's card, closing the panel. */
  | { type: 'openCard'; player: number }
  /** The card's "find path" button. */
  | { type: 'findPath' }
  /** The far end picked in the panel, or cleared to pick again. */
  | { type: 'pick'; to: number | null }
  /** The panel's close button, and a change of country: back to the card. */
  | { type: 'closePath' };

export const NO_SLOT: Slot = { kind: 'none' };

/** The slot a URL describes. A path needs a player to start from. */
export function slotFrom(player: number | null, pathTo: number | null): Slot {
  if (player === null) return NO_SLOT;
  return pathTo === null ? { kind: 'card', player } : { kind: 'path', player, to: pathTo };
}

export function nextSlot(slot: Slot, event: SlotEvent): Slot {
  switch (event.type) {
    case 'select':
      if (event.player === null) return NO_SLOT;
      // With the panel open, its near end follows the selection and the far
      // end stays: the reader is asking how someone else connects to the same
      // player. That is how it behaved before; only the empty tap changed.
      if (slot.kind === 'path') return { ...slot, player: event.player };
      return { kind: 'card', player: event.player };
    case 'openCard':
      return { kind: 'card', player: event.player };
    case 'findPath':
      return slot.kind === 'card' ? { kind: 'path', player: slot.player, to: null } : slot;
    case 'pick':
      return slot.kind === 'path' ? { ...slot, to: event.to } : slot;
    case 'closePath':
      return slot.kind === 'path' ? { kind: 'card', player: slot.player } : slot;
  }
}

export const selectedOf = (slot: Slot): number | null => (slot.kind === 'none' ? null : slot.player);
