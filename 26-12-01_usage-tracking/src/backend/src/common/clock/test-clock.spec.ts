import { TestClock } from './test-clock.js';

describe('TestClock', () => {
  it('follows real time by default', () => {
    const before = Date.now();
    const now = new TestClock().now().getTime();
    expect(now).toBeGreaterThanOrEqual(before);
    expect(now).toBeLessThanOrEqual(Date.now());
  });

  it('jumps and keeps running', () => {
    const clock = new TestClock().set('2026-12-31T23:59:00Z');
    expect(
      Math.abs(clock.now().getTime() - Date.parse('2026-12-31T23:59:00Z')),
    ).toBeLessThan(1000);
    clock.advance(60_000);
    expect(clock.now().toISOString().slice(0, 16)).toBe('2027-01-01T00:00');
  });

  it('freezes, and resets to real time', () => {
    const clock = new TestClock().freeze('2026-06-01T12:00:00Z');
    clock.advance(1_000);
    expect(clock.now().toISOString()).toBe('2026-06-01T12:00:01.000Z');
    expect(Math.abs(clock.reset().now().getTime() - Date.now())).toBeLessThan(
      1000,
    );
  });
});
