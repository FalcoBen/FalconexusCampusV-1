import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

// Returns the public URL of the stored copy, or null on any failure.
// It never throws: a broken avatar must not block sign-in.
export async function mirrorIntraAvatar(
  sourceUrl: string,
  accessToken: string,
  providerId: string,
  dir: string,
  publicBase: string,
): Promise<string | null> {
  try {
    const res = await fetch(sourceUrl, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!res.ok) return null;

    const type = res.headers.get('content-type')?.split(';')[0].trim() ?? '';
    const ext = type.split('/')[1] || 'jpg';
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0) return null;

    const name = `intra42-${providerId}.${ext}`;
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, name), buf);
    return `${publicBase}/${name}`;
  } catch {
    return null;
  }
}
