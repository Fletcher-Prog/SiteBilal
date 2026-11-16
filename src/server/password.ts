import { randomBytes, scryptSync, timingSafeEqual } from 'crypto';

export const MIN_PASSWORD = 8;

export function hashPassword(plain: string): string {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('hex')}$${scryptSync(plain, salt, 64).toString('hex')}`;
}

export const isHashed = (stored: unknown) => typeof stored === 'string' && stored.startsWith('scrypt$');

export function verifyPassword(plain: string, stored: string | null | undefined): boolean {
  if (!stored || typeof plain !== 'string') return false;
  if (!isHashed(stored)) return plain === stored;
  const [, saltHex, hashHex] = stored.split('$');
  const expected = Buffer.from(hashHex, 'hex');
  const actual = scryptSync(plain, Buffer.from(saltHex, 'hex'), expected.length);
  return timingSafeEqual(actual, expected);
}

export const generatePassword = () => randomBytes(12).toString('base64url');
