/**
 * Who frames the graph: the page, or the reader.
 *
 * This was two refs in `PartnershipGraph`: `userAdjusted`, read as "the reader
 * has moved the view", and `centeredIdRef`, the player last centred, each
 * reset on a new layout by an effect of its own and correct only in the order
 * those effects were written. Centring a picked player set `userAdjusted` as
 * well, since it claims the view, so a resize then left the view alone exactly
 * as it does after a reader's pan. But picking a player in the graph opens the
 * card beside it, which narrows the canvas: the player stayed centred in the
 * canvas as it was before the card, 178 px right of the middle of the one on
 * screen. Hercowitz in Brazil's men at a 1180 px window, measured on the live
 * site on 18 December 2026; the canvas went from 1138 px to 782.
 *
 * As one value, "centred on a player" is a state of its own, and a resize
 * centres them again. `nextCamera` is every way the camera changes, and
 * `onResize` what a resize does in each state.
 */

export type Camera =
  /** The layout is still moving, and framed every few frames. A pick waits for it to stop. */
  | { kind: 'fitting' }
  /** Stopped, with the whole graph framed. */
  | { kind: 'fitted' }
  /** Centred on a player, at whatever zoom the reader had. */
  | { kind: 'following'; player: number }
  /** The reader panned or zoomed. Only the reader moves the view now. */
  | { kind: 'free' };

export type CameraEvent =
  /** A new layout: re-tangle, a filter, another country. Whatever the view was, it starts over. */
  | { type: 'layout' }
  /** The simulation stopped moving. */
  | { type: 'settled' }
  /** A player was picked and centred. Ignored while the layout moves: they are centred once it stops. */
  | { type: 'follow'; player: number }
  /** The selection was cleared. The view stays where it is, and from here it is the reader's. */
  | { type: 'unfollow' }
  /** A pan, pinch, wheel or zoom button. */
  | { type: 'take' }
  /**
   * The Fit button. While the layout still moves, framing it once would leave
   * the rest of the animation drifting out of the frame, so it goes back to
   * being framed as it moves.
   */
  | { type: 'fit'; moving: boolean };

export const FITTING: Camera = { kind: 'fitting' };
const FITTED: Camera = { kind: 'fitted' };
const FREE: Camera = { kind: 'free' };

export function nextCamera(camera: Camera, event: CameraEvent): Camera {
  switch (event.type) {
    case 'layout':
      return FITTING;
    case 'settled':
      // A reader who took the view while it moved keeps it.
      return camera.kind === 'fitting' ? FITTED : camera;
    case 'follow':
      return camera.kind === 'fitting' ? camera : { kind: 'following', player: event.player };
    case 'unfollow':
      return camera.kind === 'following' ? FREE : camera;
    case 'take':
      return FREE;
    case 'fit':
      return event.moving ? FITTING : FITTED;
  }
}

/**
 * What a change of canvas size does to the view: frame the whole graph again,
 * centre the followed player again, or nothing. Nothing while the layout
 * moves, too: it is framed for the size it has when it stops.
 */
export function onResize(camera: Camera): { do: 'fit' } | { do: 'centre'; player: number } | { do: 'keep' } {
  if (camera.kind === 'fitted') return { do: 'fit' };
  if (camera.kind === 'following') return { do: 'centre', player: camera.player };
  return { do: 'keep' };
}

/** The view that puts a point in the middle of a canvas, at zoom `k`. */
export function centredOn(
  point: { x?: number; y?: number },
  k: number,
  canvas: { width: number; height: number },
): { x: number; y: number; k: number } {
  return { k, x: canvas.width / 2 - (point.x ?? 0) * k, y: canvas.height / 2 - (point.y ?? 0) * k };
}
