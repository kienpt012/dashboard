import { cardPayload, forForm, parseCard, scopes, type CardScope, type CitizenIdentity } from './card';

export interface Invitation { id: string; token: string; key: string; scope: CardScope }
export interface SealedCard { key: string; iv: string; data: string }

const encoder = new TextEncoder();
const curve = { name: 'ECDH', namedCurve: 'P-256' };
const base64url = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const bytesOf = (value: string) => Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));

/** Mã QR ghép thiết bị chỉ chứa khoá công khai của bên nhận và quyền gửi. */
export async function deviceKeys() {
  const pair = await crypto.subtle.generateKey(curve, false, ['deriveBits']);
  const key = base64url(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey)));
  return { key, privateKey: pair.privateKey };
}

export function fragment(invitation: Invitation) {
  return '#' + [invitation.id, invitation.token, invitation.key, invitation.scope].join('.');
}

export function parseInvitation(hash: string): Invitation | null {
  if (!/^#[\w-]{22}\.[\w-]{43}\.[\w-]{87}\.[a-zA-Z]{1,16}$/.test(hash)) return null;
  const [id, token, key, scope] = hash.slice(1).split('.');
  if (!Object.hasOwn(scopes, scope)) return null;
  if ([id, token, key].some(value => base64url(bytesOf(value)) !== value)) return null;
  if (bytesOf(key)[0] !== 4) return null;
  return { id, token, key, scope: scope as CardScope };
}

export async function comparisonCode(invitation: Invitation) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(fragment(invitation)));
  return String(new DataView(digest).getUint32(0) % 1_000_000).padStart(6, '0');
}

async function messageKey(privateKey: CryptoKey, peer: string, id: string, usage: 'encrypt' | 'decrypt') {
  const publicKey = await crypto.subtle.importKey('raw', bytesOf(peer), curve, false, []);
  const secret = await crypto.subtle.deriveBits({ name: 'ECDH', public: publicKey }, privateKey, 256);
  const material = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: bytesOf(id), info: encoder.encode('ioc/card/v1') },
    material, { name: 'AES-GCM', length: 256 }, false, [usage],
  );
}

export async function sealCard(invitation: Invitation, person: CitizenIdentity, includeReference = false): Promise<SealedCard> {
  const phone = await deviceKeys();
  const key = await messageKey(phone.privateKey, invitation.key, invitation.id, 'encrypt');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const payload = includeReference ? 'full:' + cardPayload(person) : cardPayload(forForm(person, invitation.scope));
  const encrypted = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(fragment(invitation)) },
    key, encoder.encode(payload),
  );
  return { key: phone.key, iv: base64url(iv), data: base64url(new Uint8Array(encrypted)) };
}

export async function openCard(invitation: Invitation, privateKey: CryptoKey, card: SealedCard) {
  if (card.key.length !== 87 || card.iv.length !== 16 || card.data.length > 4096) throw new Error('Gói dữ liệu không hợp lệ.');
  const key = await messageKey(privateKey, card.key, invitation.id, 'decrypt');
  const raw = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: bytesOf(card.iv), additionalData: encoder.encode(fragment(invitation)) }, key, bytesOf(card.data),
  );
  const payload = new TextDecoder('utf-8', { fatal: true }).decode(raw);
  const complete = payload.startsWith('full:');
  const person = complete ? parseCard(payload.slice(5)) : parseCard(payload, invitation.scope);
  if (!person) throw new Error('Thông tin căn cước không đúng định dạng.');
  return complete ? person : forForm(person, invitation.scope);
}
