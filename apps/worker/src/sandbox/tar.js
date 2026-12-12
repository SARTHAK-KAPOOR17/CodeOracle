/** Minimal single-file tar (ustar) helpers for the Docker archive API. No dependencies. */

const BLOCK = 512;

function octal(value, length) {
  return `${value.toString(8).padStart(length - 1, '0')}\0`;
}

/** A tar archive holding one regular file (`name` relative, no directories needed). */
export function tarFile(name, content, mode = 0o644) {
  const data = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
  if (Buffer.byteLength(name) > 100) throw new Error('tar name too long');
  const header = Buffer.alloc(BLOCK, 0);
  header.write(name, 0, 100, 'utf8');
  header.write(octal(mode, 8), 100, 8, 'ascii');
  header.write(octal(1000, 8), 108, 8, 'ascii'); // uid: the sandbox user
  header.write(octal(1000, 8), 116, 8, 'ascii'); // gid
  header.write(octal(data.length, 12), 124, 12, 'ascii');
  header.write(octal(Math.floor(Date.now() / 1000), 12), 136, 12, 'ascii');
  header.write('        ', 148, 8, 'ascii'); // checksum placeholder (spaces)
  header.write('0', 156, 1, 'ascii'); // regular file
  header.write('ustar\0', 257, 6, 'ascii');
  header.write('00', 263, 2, 'ascii');
  let sum = 0;
  for (const byte of header) sum += byte;
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 8, 'ascii');
  const padding = Buffer.alloc((BLOCK - (data.length % BLOCK)) % BLOCK, 0);
  return Buffer.concat([header, data, padding, Buffer.alloc(BLOCK * 2, 0)]);
}

/**
 * Content of the first entry of a tar archive (what Docker's getArchive returns for one file).
 * Only a regular file is accepted: a symlink or anything else is refused.
 */
export function readTarFile(buf, maxBytes) {
  if (!Buffer.isBuffer(buf) || buf.length < BLOCK) throw new Error('not a tar archive');
  const type = String.fromCharCode(buf[156]);
  if (type !== '0' && type !== '\0') throw new Error('not a regular file');
  const size = parseInt(buf.subarray(124, 136).toString('ascii').replace(/\0.*$/, '').trim(), 8);
  if (!Number.isFinite(size) || size < 0) throw new Error('bad tar header');
  if (size > maxBytes) throw new Error('file too large');
  if (buf.length < BLOCK + size) throw new Error('truncated tar archive');
  return buf.subarray(BLOCK, BLOCK + size);
}
