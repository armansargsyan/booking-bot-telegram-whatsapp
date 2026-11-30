import { describe, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import { InvalidDataError } from '../common/errors';
import {
  cleanLanguage,
  cleanName,
  cleanPhone,
  FirestoreCustomersRepository,
} from './customers.repository';

describe('customer profile cleaning', () => {
  it('cleanName trims, collapses spaces and caps at 100 code points', () => {
    expect(cleanName('  Anna   Petrosyan ')).toBe('Anna Petrosyan');
    expect(cleanName('   ')).toBe('');
    expect(cleanName('x'.repeat(150))).toHaveLength(100);
    // 99 letters + an emoji (2 UTF-16 units) + more: the emoji stays whole.
    const name = cleanName('a'.repeat(99) + '💈' + 'b');
    expect(Array.from(name)).toHaveLength(100);
    expect(name.endsWith('💈')).toBe(true);
  });

  it('cleanLanguage keeps language codes only', () => {
    expect(cleanLanguage('en')).toBe('en');
    expect(cleanLanguage('pt-BR')).toBe('pt-BR');
    for (const bad of [null, undefined, '', 'English', 'e', 'x'.repeat(40)]) {
      expect(cleanLanguage(bad)).toBeNull();
    }
  });

  it('cleanPhone keeps E.164-ish numbers only', () => {
    expect(cleanPhone('+37499000000')).toBe('+37499000000');
    expect(cleanPhone('37499000000')).toBe('37499000000');
    for (const bad of [
      null,
      undefined,
      '',
      '+374 99 000000',
      'call me',
      '12345',
    ]) {
      expect(cleanPhone(bad)).toBeNull();
    }
  });
});

describe('FirestoreCustomersRepository', () => {
  it('rejects a bad chat id as InvalidDataError, before touching Firestore', async () => {
    const collection = vi.fn(() => ({ doc: vi.fn() }));
    const repo = new FirestoreCustomersRepository({
      collection,
    } as unknown as Firestore);
    await expect(repo.get('fade-and-co', 'telegram', 'a/b')).rejects.toThrow(
      InvalidDataError,
    );
  });
});
