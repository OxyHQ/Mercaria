import { describe, expect, it } from 'vitest';
import { shouldForwardWheel, type WheelContext } from '../scroll-wheel';

const plain = { scrollsVertically: false, isPageScroller: false, isFrame: false, isInert: false };
const frame = { ...plain, isFrame: true };

const wheel = (path: WheelContext['path'], extra: Partial<WheelContext> = {}): WheelContext => ({
  ctrlKey: false,
  defaultPrevented: false,
  path,
  ...extra,
});

describe('shouldForwardWheel', () => {
  it('forwards a turn over the navigation rail or the frame gutter to the page', () => {
    expect(shouldForwardWheel(wheel([plain, plain, frame]))).toBe(true);
    expect(shouldForwardWheel(wheel([frame]))).toBe(true);
  });

  it('leaves the turn to the page scroller when it is over it', () => {
    expect(shouldForwardWheel(wheel([plain, { ...plain, isPageScroller: true }, frame]))).toBe(
      false,
    );
  });

  it('leaves the turn to anything between the pointer and the frame that scrolls itself', () => {
    expect(shouldForwardWheel(wheel([plain, { ...plain, scrollsVertically: true }, frame]))).toBe(
      false,
    );
  });

  it('never takes a pinch-zoom or a turn somebody already handled', () => {
    expect(shouldForwardWheel(wheel([plain, frame], { ctrlKey: true }))).toBe(false);
    expect(shouldForwardWheel(wheel([plain, frame], { defaultPrevented: true }))).toBe(false);
  });

  it('never takes a turn over a dialog or menu above the frame', () => {
    expect(shouldForwardWheel(wheel([plain, plain]))).toBe(false);
    expect(shouldForwardWheel(wheel([]))).toBe(false);
  });

  it('never scrolls the page behind a modal (an inert frame)', () => {
    expect(shouldForwardWheel(wheel([plain, { ...frame, isInert: true }]))).toBe(false);
  });
});
