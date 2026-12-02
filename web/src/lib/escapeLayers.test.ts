import { describe, expect, it } from 'vitest';
import { createLayerStack } from './escapeLayers';

describe('the Escape stack', () => {
  it('closes the innermost layer, and only it', () => {
    const closed: string[] = [];
    const stack = createLayerStack();
    stack.push(() => closed.push('card'));
    stack.push(() => closed.push('panel'));
    expect(stack.escape()).toBe(true);
    expect(closed).toEqual(['panel']);
  });

  it('reaches the next layer once the top one is gone', () => {
    const closed: string[] = [];
    const stack = createLayerStack();
    stack.push(() => closed.push('card'));
    const popPanel = stack.push(() => closed.push('panel'));
    popPanel();
    stack.escape();
    expect(closed).toEqual(['card']);
  });

  it('removes a layer from the middle without disturbing the order', () => {
    // The search list can close while the help tip, opened after it, is up.
    const closed: string[] = [];
    const stack = createLayerStack();
    stack.push(() => closed.push('card'));
    const popList = stack.push(() => closed.push('list'));
    stack.push(() => closed.push('tip'));
    popList();
    stack.escape();
    expect(closed).toEqual(['tip']);
    expect(stack.size).toBe(2);
  });

  it('leaves the key alone when nothing is open', () => {
    expect(createLayerStack().escape()).toBe(false);
  });

  it('pops a layer once, however many times its cleanup runs', () => {
    const stack = createLayerStack();
    stack.push(() => {});
    const pop = stack.push(() => {});
    pop();
    pop();
    expect(stack.size).toBe(1);
  });
});
