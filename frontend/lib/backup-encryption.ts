/** 本机Web Crypto加密；密码不上传、不保存，固定KDF参数避免文件控制资源消耗。 */
import { MAX_BACKUP_BYTES, validateBackupText } from './backup';

const ITERATIONS = 600_000;
export const MAX_ENCRYPTED_BYTES = 24 * 1024 * 1024;

export function isEncryptedBackup(raw:string):boolean {
  try {
    const value:unknown=JSON.parse(raw);
    return !!value&&typeof value==='object'&&!Array.isArray(value)&&(value as Record<string,unknown>).format==='travel-copilot-encrypted';
  } catch {
    if(new TextEncoder().encode(raw).length>MAX_BACKUP_BYTES)throw new Error('文件超过 16 MiB 上限，请选择完整且符合限制的备份。');
    throw new Error('文件不是有效的 JSON 备份。');
  }
}

function validatePortable(raw:string):void {
  if(new TextEncoder().encode(raw).length>MAX_BACKUP_BYTES)throw new Error('备份超过16 MiB。');
  const value=JSON.parse(raw) as Record<string,unknown>;
  if(value?.format==='travel-copilot-workspace-backup'&&value.schema_version===1&&Array.isArray(value.trips)&&Array.isArray(value.experiences)&&typeof value.checksum==='string'&&/^[a-f0-9]{64}$/.test(value.checksum))return;
  validateBackupText(raw);
}

function base64(bytes: Uint8Array): string {
  let text = '';
  for (let offset = 0; offset < bytes.length; offset += 8192) text += String.fromCharCode(...bytes.slice(offset, offset + 8192));
  return btoa(text);
}

function decode(value: string): Uint8Array<ArrayBuffer> {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(value) || value.length % 4) throw new Error('Invalid encoding');
  return Uint8Array.from(atob(value), character => character.charCodeAt(0));
}

async function key(password: string, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  if (!globalThis.crypto?.subtle) throw new Error('密码备份需要支持 Web Crypto 的 HTTPS 浏览器。');
  if (password.length < 12 || password.length > 128) throw new Error('备份密码须为12至128个字符；请自行妥善保管，无法找回。');
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name:'PBKDF2', hash:'SHA-256', salt, iterations:ITERATIONS }, material,
    { name:'AES-GCM', length:256 }, false, ['encrypt','decrypt']);
}

export async function encryptBackup(raw: string, password: string): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('密码备份需要支持 Web Crypto 的 HTTPS 浏览器。');
  validatePortable(raw);
  const salt = crypto.getRandomValues(new Uint8Array(16)), nonce = crypto.getRandomValues(new Uint8Array(12));
  const secret = await key(password, salt);
  const encrypted = await crypto.subtle.encrypt({ name:'AES-GCM', iv:nonce,
    additionalData:new TextEncoder().encode('travel-copilot-encrypted:1') }, secret, new TextEncoder().encode(raw));
  return JSON.stringify({ format:'travel-copilot-encrypted', schema_version:1, algorithm:'AES-256-GCM',
    kdf:'PBKDF2-SHA256', iterations:ITERATIONS, salt:base64(salt), nonce:base64(nonce), ciphertext:base64(new Uint8Array(encrypted)) });
}

export async function decryptBackup(raw: string, password: string): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('密码备份需要支持 Web Crypto 的 HTTPS 浏览器。');
  if (new TextEncoder().encode(raw).length > MAX_ENCRYPTED_BYTES) throw new Error('加密文件超过24 MiB上限。');
  try {
    const value = JSON.parse(raw) as Record<string, unknown>;
    if (Object.keys(value).sort().join(',') !== 'algorithm,ciphertext,format,iterations,kdf,nonce,salt,schema_version' ||
      value.format !== 'travel-copilot-encrypted' || value.schema_version !== 1 || value.algorithm !== 'AES-256-GCM' ||
      value.kdf !== 'PBKDF2-SHA256' || value.iterations !== ITERATIONS || typeof value.salt !== 'string' ||
      typeof value.nonce !== 'string' || typeof value.ciphertext !== 'string') throw new Error('Invalid envelope');
    const salt = decode(value.salt), nonce = decode(value.nonce), ciphertext = decode(value.ciphertext);
    if (salt.length !== 16 || nonce.length !== 12 || ciphertext.length > MAX_BACKUP_BYTES + 16 || ciphertext.length < 17) throw new Error('Invalid size');
    const secret = await key(password, salt);
    const decrypted = await crypto.subtle.decrypt({ name:'AES-GCM', iv:nonce,
      additionalData:new TextEncoder().encode('travel-copilot-encrypted:1') }, secret, ciphertext);
    const plain = new TextDecoder('utf-8', { fatal:true }).decode(decrypted);
    validatePortable(plain);
    return plain;
  } catch { throw new Error('无法解密：密码不正确、文件损坏或格式不兼容，未导入任何数据。'); }
}
