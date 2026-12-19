// @vitest-environment jsdom
/**
 * The photograph viewer when a copy fails to load.
 *
 * Rendered here rather than in the end-to-end suite because that suite can
 * only reach the viewer in a build with photographs switched on, which needs
 * FIVB's photo lists, and CI builds without (tournament-photos.spec.ts). jsdom
 * loads no image, so each test says which copy failed or landed by firing the
 * element's own event, which is what React listens to.
 */

import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TournamentPhoto } from '../../../shared/schema';
import TournamentPhotos from './TournamentPhotos';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PHOTOS: TournamentPhoto[] = [
  [101, 'Mol blocks in the final', '2019-07-07T16:20:00', 1],
  [102, 'The podium', null, 0],
];

let root: Root | null = null;
let container: HTMLElement;

beforeEach(async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: true, json: async () => ({ photos: PHOTOS }) })),
  );
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root!.render(createElement(TournamentPhotos, { code: 'MGST2019', count: PHOTOS.length })));
  await act(async () => container.querySelector<HTMLButtonElement>('.photo-strip li button')!.click());
});
afterEach(async () => {
  await act(async () => root?.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const $ = (selector: string) => container.querySelector<HTMLImageElement>(`.photo-viewer ${selector}`);
const fire = (selector: string, type: 'load' | 'error') =>
  act(async () => void $(selector)!.dispatchEvent(new Event(type)));

it('opens on the thumbnail and sharpens when the large copy lands', async () => {
  expect($('.photo-lo')!.alt).toBe('');
  expect($('.photo-hi')!.alt).toBe('Mol blocks in the final');
  expect($('.photo-shot')!.classList.contains('is-sharp')).toBe(false);
  await fire('.photo-hi', 'load');
  expect($('.photo-shot')!.classList.contains('is-sharp')).toBe(true);
});

it('keeps the thumbnail, now carrying the caption, when the large copy fails', async () => {
  await fire('.photo-hi', 'error');
  expect($('.photo-hi')).toBeNull();
  expect($('.photo-lo')!.alt).toBe('Mol blocks in the final');
});

it('lets the large copy take the height when the thumbnail fails', async () => {
  // Placed over a failed thumbnail it had 20 px to load into.
  await fire('.photo-lo', 'error');
  expect($('.photo-lo')).toBeNull();
  expect($('.photo-shot')!.classList.contains('no-placeholder')).toBe(true);
  expect($('.photo-hi')).not.toBeNull();
});

it('draws no box, and keeps the caption, when both fail', async () => {
  await fire('.photo-lo', 'error');
  await fire('.photo-hi', 'error');
  expect($('.photo-shot')).toBeNull();
  expect(container.querySelector('.photo-viewer .photo-caption')!.textContent).toBe('Mol blocks in the final');
});

it('starts the next photograph afresh', async () => {
  await fire('.photo-hi', 'error');
  await act(async () => container.querySelector<HTMLButtonElement>('.photo-viewer nav button:last-child')!.click());
  expect($('.photo-hi')!.alt).toBe('The podium');
  expect($('.photo-lo')!.alt).toBe('');
  expect($('.photo-shot')!.classList.contains('is-sharp')).toBe(false);
});
