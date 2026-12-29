// Keeps digits and, when `decimals` allows it, one point. es-MX groups thousands with commas, so
// every comma goes. This runs on each keystroke, so "1," can't be told apart from a decimal comma.
export function sanitizeNumber(text: string, decimals: number): string {
  const clean = text.replace(/[^\d.]/g, '');
  const [whole = '', ...rest] = clean.split('.');
  if (decimals === 0 || !clean.includes('.')) return whole;
  return `${whole}.${rest.join('').slice(0, decimals)}`;
}

// Digits, plus a + only where it means something: at the very start.
export function sanitizePhone(text: string): string {
  const clean = text.replace(/[^\d+]/g, '');
  return (clean.startsWith('+') ? '+' : '') + clean.replace(/\+/g, '');
}
