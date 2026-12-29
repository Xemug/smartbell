// Keeps digits and, when `decimals` allows it, one point. es-MX groups thousands with commas, so
// every comma goes. This runs on each keystroke, so "1," can't be told apart from a decimal comma.
export function sanitizeNumber(text: string, decimals: number): string {
  const clean = text.replace(/[^\d.]/g, '');
  const [whole = '', ...rest] = clean.split('.');
  if (decimals === 0 || !clean.includes('.')) return whole;
  return `${whole}.${rest.join('').slice(0, decimals)}`;
}

// Groups the thousands of a sanitized number for display: "1440.5" becomes "1,440.5". Works on the
// text, not a Number, so a half-typed "1440." keeps its point.
export function groupThousands(value: string): string {
  const [whole = '', ...rest] = value.split('.');
  return [whole.replace(/\B(?=(\d{3})+$)/g, ','), ...rest].join('.');
}

// Digits, plus a + only where it means something: at the very start.
export function sanitizePhone(text: string): string {
  const clean = text.replace(/[^\d+]/g, '');
  return (clean.startsWith('+') ? '+' : '') + clean.replace(/\+/g, '');
}
