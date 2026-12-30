import { describe, expect, it } from 'vitest';
import { crc32, readZip, writeZip } from '../src/domain/zip';

const enc = (s: string) => new TextEncoder().encode(s);

describe('pawn zip (stored entries)', () => {
  it('round-trips text, binary and unicode-named entries', async () => {
    const binary = new Uint8Array(256).map((_, i) => i);
    const zip = writeZip([
      { name: 'manifest.json', data: enc('{"hello":"wörld"}') },
      { name: 'database/pawn-data.sqlite', data: binary },
      { name: 'empty.txt', data: new Uint8Array(0) },
    ]);
    const entries = await readZip(zip);
    expect(new TextDecoder().decode(entries.get('manifest.json'))).toBe('{"hello":"wörld"}');
    expect(entries.get('database/pawn-data.sqlite')).toEqual(binary);
    expect(entries.get('empty.txt')).toEqual(new Uint8Array(0));
  });

  it('detects corruption via CRC mismatch', async () => {
    const zip = writeZip([{ name: 'a.txt', data: enc('hello pawn') }]);
    const corrupted = new Uint8Array(zip);
    corrupted[40] ^= 0xff; // flip a data byte
    await expect(readZip(corrupted)).rejects.toThrow(/CRC mismatch/);
  });

  it('rejects non-ZIP input', async () => {
    await expect(readZip(enc('this is not a backup'))).rejects.toThrow(/Not a valid Pawn backup/);
  });

  it('crc32 matches the standard check value', () => {
    expect(crc32(enc('123456789'))).toBe(0xcbf43926);
  });
});
