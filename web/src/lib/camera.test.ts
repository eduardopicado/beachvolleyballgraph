import { describe, expect, it } from 'vitest';
import { centredOn, FITTING, nextCamera, onResize, type Camera } from './camera';

const FITTED: Camera = { kind: 'fitted' };
const FREE: Camera = { kind: 'free' };
const follows = (player: number): Camera => ({ kind: 'following', player });

describe('nextCamera', () => {
  it('starts over on a new layout, whoever had the view', () => {
    for (const c of [FITTING, FITTED, FREE, follows(7)]) expect(nextCamera(c, { type: 'layout' })).toEqual(FITTING);
  });

  it('frames the graph once it stops, unless the reader took the view while it moved', () => {
    expect(nextCamera(FITTING, { type: 'settled' })).toEqual(FITTED);
    expect(nextCamera(FREE, { type: 'settled' })).toEqual(FREE);
  });

  it('follows a pick from any settled view, the reader’s own included, but not mid-layout', () => {
    expect(nextCamera(FITTED, { type: 'follow', player: 3 })).toEqual(follows(3));
    expect(nextCamera(FREE, { type: 'follow', player: 3 })).toEqual(follows(3));
    expect(nextCamera(follows(2), { type: 'follow', player: 3 })).toEqual(follows(3));
    expect(nextCamera(FITTING, { type: 'follow', player: 3 })).toEqual(FITTING);
  });

  it('hands the view to the reader when the selection clears, and nowhere else', () => {
    expect(nextCamera(follows(3), { type: 'unfollow' })).toEqual(FREE);
    expect(nextCamera(FITTED, { type: 'unfollow' })).toEqual(FITTED);
    expect(nextCamera(FITTING, { type: 'unfollow' })).toEqual(FITTING);
  });

  it('gives the view to the reader on any pan or zoom', () => {
    for (const c of [FITTING, FITTED, FREE, follows(7)]) expect(nextCamera(c, { type: 'take' })).toEqual(FREE);
  });

  it('fits once when settled, and keeps fitting when the layout still moves', () => {
    expect(nextCamera(follows(3), { type: 'fit', moving: false })).toEqual(FITTED);
    expect(nextCamera(FREE, { type: 'fit', moving: true })).toEqual(FITTING);
  });
});

describe('onResize', () => {
  it('re-frames a fitted graph, re-centres a followed player, and leaves the rest', () => {
    expect(onResize(FITTED)).toEqual({ do: 'fit' });
    expect(onResize(follows(9))).toEqual({ do: 'centre', player: 9 });
    expect(onResize(FREE)).toEqual({ do: 'keep' });
    expect(onResize(FITTING)).toEqual({ do: 'keep' });
  });
});

describe('centredOn', () => {
  it('puts the point in the middle of the canvas at the given zoom', () => {
    const view = centredOn({ x: 100, y: -40 }, 2, { width: 800, height: 500 });
    expect(view).toEqual({ k: 2, x: 400 - 200, y: 250 + 80 });
    expect(100 * view.k + view.x).toBe(400);
    expect(-40 * view.k + view.y).toBe(250);
  });
});
