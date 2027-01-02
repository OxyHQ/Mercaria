import { describe, expect, it } from 'vitest';
import {
  RESTORE_WINDOW_MS,
  ScrollMemory,
  type RestorableScroller,
  restoreScroll,
} from '../scroll-memory';

describe('ScrollMemory', () => {
  it('reads the top for a page never seen and the saved offset for one that was left', () => {
    const memory = new ScrollMemory();
    expect(memory.read('/p/a?')).toBe(0);
    memory.save('/p/a?', 731.4);
    expect(memory.read('/p/a?')).toBe(731);
    expect(memory.read('/p/b?')).toBe(0);
  });

  it('keeps the latest offset for a page and ignores offsets that are not numbers', () => {
    const memory = new ScrollMemory();
    memory.save('/', 300);
    memory.save('/', 120);
    memory.save('/', Number.NaN);
    expect(memory.read('/')).toBe(120);
  });

  it('forgets the least recently saved page past its limit', () => {
    const memory = new ScrollMemory(3);
    for (const key of ['a', 'b', 'c']) memory.save(key, 10);
    memory.save('a', 20);
    memory.save('d', 30);
    expect(memory.read('b')).toBe(0);
    expect(memory.read('a')).toBe(20);
    expect(memory.read('d')).toBe(30);
  });
});

/** A scroller that clamps like a browser does, with content that can grow. */
function scroller(height: { content: number; view: number }) {
  const listeners = new Map<string, () => void>();
  let top = 0;
  const node: RestorableScroller & { grow(to: number): void; fire(type: string): void } = {
    get scrollTop() {
      return top;
    },
    set scrollTop(value: number) {
      top = Math.max(0, Math.min(value, height.content - height.view));
    },
    addEventListener: (type, listener) => void listeners.set(type, listener),
    removeEventListener: (type) => void listeners.delete(type),
    grow(to) {
      height.content = to;
    },
    fire: (type) => listeners.get(type)?.(),
  };
  return node;
}

function clock() {
  let time = 0;
  const queue: Array<() => void> = [];
  return {
    scheduler: {
      now: () => time,
      frame: (callback: () => void) => queue.push(callback),
      cancel: () => undefined,
    },
    /** Run one frame of `ms`. */
    tick(ms = 16) {
      time += ms;
      for (const callback of queue.splice(0)) callback();
    },
    queued: () => queue.length,
  };
}

describe('restoreScroll', () => {
  it('puts a page back where it was left as soon as it is tall enough', () => {
    const node = scroller({ content: 400, view: 400 });
    const frames = clock();
    let settled = false;
    restoreScroll(node, 700, () => (settled = true), frames.scheduler);
    // The page is still drawing: the write is clamped and the restore keeps trying.
    expect(node.scrollTop).toBe(0);
    expect(settled).toBe(false);
    node.grow(3000);
    frames.tick();
    expect(node.scrollTop).toBe(700);
    expect(settled).toBe(true);
    expect(frames.queued()).toBe(0);
  });

  it('settles a page that was never seen at the top at once', () => {
    const node = scroller({ content: 3000, view: 400 });
    node.scrollTop = 900;
    let settled = false;
    restoreScroll(node, 0, () => (settled = true), clock().scheduler);
    expect(node.scrollTop).toBe(0);
    expect(settled).toBe(true);
  });

  it('gives up after its window when the page never gets tall enough', () => {
    const node = scroller({ content: 500, view: 400 });
    const frames = clock();
    let settled = false;
    restoreScroll(node, 9000, () => (settled = true), frames.scheduler);
    frames.tick(RESTORE_WINDOW_MS + 1);
    expect(settled).toBe(true);
    expect(frames.queued()).toBe(0);
  });

  it('lets go the moment the person scrolls for themselves', () => {
    for (const event of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
      const node = scroller({ content: 400, view: 400 });
      const frames = clock();
      let settled = false;
      restoreScroll(node, 700, () => (settled = true), frames.scheduler);
      node.fire(event);
      expect(settled, event).toBe(true);
      node.grow(3000);
      frames.tick();
      expect(node.scrollTop, event).toBe(0);
    }
  });

  it('can be abandoned, and settles only once', () => {
    const node = scroller({ content: 400, view: 400 });
    let settled = 0;
    const abandon = restoreScroll(node, 700, () => settled++, clock().scheduler);
    abandon();
    abandon();
    expect(settled).toBe(1);
  });
});
