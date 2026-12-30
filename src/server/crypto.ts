import crypto from 'node:crypto';
import type { Request } from 'express';

const RECOVERY_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const GUEST_ANIMALS = [
  'Owl',
  'Fox',
  'Robin',
  'Panda',
  'Koala',
  'Otter',
  'Finch',
  'Badger',
  'Falcon',
  'Tiger',
];

export const CREATOR_COOKIE_NAME = 'fc_creator';
export const PARTICIPANT_COOKIE_NAME = 'fc_participant';
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export function generateSlug(): string {
  return crypto.randomBytes(9).toString('base64url');
}

export function generateRecoveryCode(): string {
  const bytes = crypto.randomBytes(12);
  let chars = '';
  for (let i = 0; i < 12; i += 1) {
    chars += RECOVERY_ALPHABET[bytes[i] % RECOVERY_ALPHABET.length];
  }
  return `FC-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

export function normalizeRecoveryCode(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function hashRecoveryCode(code: string): Promise<string> {
  const normalized = normalizeRecoveryCode(code);
  const salt = crypto.randomBytes(16);
  return new Promise((resolve, reject) => {
    crypto.scrypt(normalized, salt, 32, { N: 16384, r: 8, p: 1 }, (err, derived) => {
      if (err) return reject(err);
      resolve(`scrypt:${salt.toString('hex')}:${derived.toString('hex')}`);
    });
  });
}

export function verifyRecoveryCode(input: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return Promise.resolve(false);
  }
  const [, saltHex, expectedHex] = parts;
  if (!saltHex || !expectedHex) {
    return Promise.resolve(false);
  }
  const salt = Buffer.from(saltHex, 'hex');
  const expected = Buffer.from(expectedHex, 'hex');
  const normalized = normalizeRecoveryCode(input);

  return new Promise((resolve, reject) => {
    crypto.scrypt(normalized, salt, expected.length, { N: 16384, r: 8, p: 1 }, (err, derived) => {
      if (err) return reject(err);
      if (derived.length !== expected.length) return resolve(false);
      resolve(crypto.timingSafeEqual(derived, expected));
    });
  });
}

export function generateOpaqueToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function generateGuestName(): string {
  const animal = GUEST_ANIMALS[crypto.randomInt(0, GUEST_ANIMALS.length)];
  const num = crypto.randomInt(10, 99);
  return `Guest ${animal} ${num}`;
}

export function isSecureRequest(req: Request): boolean {
  const forwardedProto = req.headers['x-forwarded-proto'];
  if (typeof forwardedProto === 'string') {
    return forwardedProto.split(',')[0].trim() === 'https';
  }
  return req.secure;
}
