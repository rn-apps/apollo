import { TestBed } from '@angular/core/testing';
import { layoutFor, Viewport } from './viewport';

const setWidth = (n: number) => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: n });
  window.dispatchEvent(new Event('resize'));
};

describe('viewport', () => {
  it('S2.5.2: layoutFor maps widths', () => {
    expect(layoutFor(1280)).toBe('full');
    expect(layoutFor(1000)).toBe('icons');
    expect(layoutFor(820)).toBe('icons');
    expect(layoutFor(700)).toBe('tabs');
    expect(layoutFor(819)).toBe('tabs');
  });

  it('S2.5.2: Viewport follows resize', () => {
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: 1280,
    });
    const viewport = TestBed.inject(Viewport);
    expect(viewport.layout()).toBe('full');
    setWidth(700);
    expect(viewport.layout()).toBe('tabs');
    setWidth(1000);
    expect(viewport.layout()).toBe('icons');
  });

  it('S5.1.6: wide from 1440', () => {
    setWidth(1439);
    const viewport = TestBed.inject(Viewport);
    expect(viewport.wide()).toBe(false);
    setWidth(1440);
    expect(viewport.wide()).toBe(true);
    setWidth(1024);
    expect(viewport.wide()).toBe(false);
  });
});
