/* =====================================================================
   src/images.js — captures d'écran dans Cloudflare R2
   ---------------------------------------------------------------------
   Liaison R2 « IMAGES » (wrangler.toml ou tableau de bord Pages).
     POST   /api/images           corps = image JPEG/PNG/WebP (5 Mo max)
                                  → { id: "<userId>/<id>.jpg" }
     GET    /api/images/<id>      sert l'image (cache navigateur 1 an)
     DELETE /api/images/<id>      propriétaire ou admin
   Le navigateur compresse déjà les images (1600 px, JPEG) avant envoi.
   ===================================================================== */
import { HttpError, json, uid } from './util.js';

const MAX = 5 * 1024 * 1024;

function bucket(env) {
  if (!env.IMAGES) throw new HttpError(500, 'Stockage des captures non configuré : ajoutez la liaison R2 « IMAGES » (voir le guide, étape 5).');
  return env.IMAGES;
}

function sniff(bytes) {
  if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) return ['image/jpeg', 'jpg'];
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) return ['image/png', 'png'];
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45) return ['image/webp', 'webp'];
  return null;
}

export async function uploadImage(request, env, me) {
  const len = +request.headers.get('Content-Length') || 0;
  if (len > MAX) throw new HttpError(413, 'Image trop lourde (5 Mo max)');
  const buf = await request.arrayBuffer();
  if (buf.byteLength > MAX) throw new HttpError(413, 'Image trop lourde (5 Mo max)');
  const type = sniff(new Uint8Array(buf.slice(0, 12)));
  if (!type) throw new HttpError(415, 'Format non accepté (JPEG, PNG ou WebP)');
  const key = `${me.id}/${uid()}.${type[1]}`;
  await bucket(env).put(key, buf, { httpMetadata: { contentType: type[0], cacheControl: 'public, max-age=31536000, immutable' } });
  return json({ ok: true, id: key });
}

export async function getImage(env, key) {
  const obj = await bucket(env).get(key);
  if (!obj) return new Response('Image introuvable', { status: 404 });
  return new Response(obj.body, {
    headers: {
      'Content-Type': obj.httpMetadata?.contentType || 'image/jpeg',
      'Cache-Control': 'public, max-age=31536000, immutable',
      ETag: obj.httpEtag,
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

export async function deleteImage(env, me, key) {
  if (!me.isAdmin && !key.startsWith(me.id + '/')) throw new HttpError(403, 'Action non autorisée');
  await bucket(env).delete(key);
  return json({ ok: true });
}

export const validKey = k => /^[A-Za-z0-9-]{1,64}\/[a-z0-9]{6,40}\.(jpg|png|webp)$/.test(k);
