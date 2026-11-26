import { digitsOf, resetCodeProblem } from '@/lib/reset-code';

describe('resetCodeProblem', () => {
  it('accepts a code however it was typed', () => {
    expect(resetCodeProblem('12345678')).toBeNull();
    expect(resetCodeProblem('1234 5678')).toBeNull();
    expect(resetCodeProblem('1234-5678')).toBeNull();
  });

  it('keeps leading zeros, which are part of the code', () => {
    expect(digitsOf('0012 3456')).toBe('00123456');
    expect(resetCodeProblem('0012 3456')).toBeNull();
  });

  it('asks for a code when there is none', () => {
    expect(resetCodeProblem('')).toBe('Enter the code the shop gave you.');
    expect(resetCodeProblem('   ')).toBe('Enter the code the shop gave you.');
  });

  it('catches an obviously wrong length before it costs an attempt', () => {
    expect(resetCodeProblem('1234')).toMatch(/8 digits/);
    expect(resetCodeProblem('123456789')).toMatch(/8 digits/);
  });
});
