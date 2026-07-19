// Cloudflare Worker — SSO per-individu (Cloudflare Access) + pembatasan
// SATU PERANGKAT AKTIF per email (disimpan di Cloudflare KV), TANPA masa kedaluwarsa
// dan TANPA opsi ambil-alih mandiri — ikatan hanya bisa dilepas oleh admin lewat
// penghapusan manual entri KV.
//
// Alur:
//   1. Cloudflare Access memverifikasi identitas pengguna (email) sebelum permintaan
//      sampai ke Worker ini — dikonfigurasi lewat dashboard Zero Trust, bukan kode.
//   2. Worker memverifikasi JWT dari Access (defense-in-depth).
//   3. Worker memberi setiap peramban sebuah "device_id" (cookie acak jangka panjang).
//   4. Worker mengecek ke KV: perangkat mana yang sedang terikat untuk email ini.
//      - Belum ada yang terikat / device_id cocok → diizinkan, ikat/perbarui waktu aktif.
//      - Device_id berbeda → diblokir, hanya menampilkan halaman info (tanpa tombol apa
//        pun). Satu-satunya cara melepas ikatan adalah admin menghapus entri KV terkait.
//
// KONFIGURASI WAJIB (lihat README.md):
//   - Secret ACCESS_TEAM_DOMAIN, ACCESS_AUD (dari Cloudflare Access, sama seperti versi SSO)
//   - Secret ANTHROPIC_API_KEY
//   - KV Namespace binding bernama "DEVICE_BINDINGS"

const MODEL = "claude-sonnet-4-6";
const MAX_TOKENS = 1000;
const MAX_INPUT_CHARS = 12000;
const DEVICE_COOKIE = "vmt_device_id";
const DEVICE_COOKIE_MAX_AGE = 60 * 60 * 24 * 400; // ~400 hari (batas maksimum cookie modern)

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    // 1. Verifikasi identitas dari Cloudflare Access.
    const identity = await verifyAccessJwt(request, env);
    if (!identity) {
      return json(
        {
          error: {
            message:
              "Permintaan ini tidak lolos verifikasi Cloudflare Access. Pastikan domain ini diakses lewat Access dan ACCESS_TEAM_DOMAIN/ACCESS_AUD sudah diatur benar."
          }
        },
        401
      );
    }

    // 2. Pastikan device_id ada (buat baru bila belum).
    const { deviceId, isNewDevice } = getOrCreateDeviceId(request);
    const cookieToSet = isNewDevice
      ? `${DEVICE_COOKIE}=${deviceId}; Path=/; Max-Age=${DEVICE_COOKIE_MAX_AGE}; HttpOnly; Secure; SameSite=Lax`
      : null;

    // 3. Cek status pengikatan perangkat untuk email ini.
    const binding = await checkDeviceBinding(env, identity.email, deviceId);

    if (binding.status === "blocked") {
      return attachCookie(htmlBlockedPage(binding.lastSeenMinutesAgo), cookieToSet);
    }

    // 4. Rute normal.
    if (url.pathname === "/api/whoami") {
      return attachCookie(json({ email: identity.email }, 200), cookieToSet);
    }
    if (url.pathname === "/api/claude") {
      return attachCookie(await handleClaude(request, env), cookieToSet);
    }

    return attachCookie(await env.ASSETS.fetch(request), cookieToSet);
  }
};

/* ---------------- Pengikatan perangkat (KV) ---------------- */

async function checkDeviceBinding(env, email, deviceId) {
  if (!env.DEVICE_BINDINGS) {
    // KV belum dikonfigurasi — jangan blokir siapa pun, tapi ini TIDAK membatasi apa pun.
    return { status: "ok" };
  }

  const raw = await env.DEVICE_BINDINGS.get(email);
  const now = Date.now();

  if (!raw) {
    await bindDevice(env, email, deviceId);
    return { status: "ok" };
  }

  let binding;
  try {
    binding = JSON.parse(raw);
  } catch (_e) {
    binding = null;
  }

  if (!binding || binding.deviceId === deviceId) {
    await bindDevice(env, email, deviceId);
    return { status: "ok" };
  }

  return {
    status: "blocked",
    lastSeenMinutesAgo: Math.max(0, Math.round((now - binding.lastSeen) / 60000))
  };
}

async function bindDevice(env, email, deviceId) {
  if (!env.DEVICE_BINDINGS) return;
  await env.DEVICE_BINDINGS.put(email, JSON.stringify({ deviceId, lastSeen: Date.now() }));
}

function getOrCreateDeviceId(request) {
  const cookieHeader = request.headers.get("Cookie") || "";
  const match = cookieHeader.match(new RegExp(`${DEVICE_COOKIE}=([^;]+)`));
  if (match) return { deviceId: match[1], isNewDevice: false };
  return { deviceId: crypto.randomUUID(), isNewDevice: true };
}

function attachCookie(response, cookieToSet) {
  if (!cookieToSet) return response;
  const newResponse = new Response(response.body, response);
  newResponse.headers.append("Set-Cookie", cookieToSet);
  return newResponse;
}

/* ---------------- Halaman blokir perangkat ---------------- */

function pageShell(title, bodyHtml) {
  return `<!DOCTYPE html>
<html lang="id"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${title}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Fraunces:ital,opsz,wght@0,9..144,500;0,9..144,600&family=Plus+Jakarta+Sans:wght@400;500;600;700&display=swap" rel="stylesheet">
<style>
  :root{--bg:#0F1B33;--bg-elev:#172745;--bg-panel:#1D3157;--ink:#F3ECDA;--ink-dim:#AEB9D3;
    --ink-faint:#7C88A6;--line:rgba(243,236,218,0.13);--line-strong:rgba(243,236,218,0.24);
    --gold:#C9A227;--gold-soft:#E4C766;--amber:#E2A33D;}
  *{box-sizing:border-box;}
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;
    background:radial-gradient(1200px 800px at 85% -10%, rgba(201,162,39,0.08), transparent 60%),
      radial-gradient(900px 700px at -10% 110%, rgba(62,143,134,0.10), transparent 55%), var(--bg);
    font-family:'Plus Jakarta Sans', sans-serif; color:var(--ink);}
  .card{width:100%;max-width:420px;background:var(--bg-elev);border:1px solid var(--line);
    border-radius:16px;padding:34px 32px 30px;}
  .eyebrow{font-size:11px;letter-spacing:0.12em;text-transform:uppercase;color:var(--gold-soft);margin-bottom:10px;}
  h1{font-family:'Fraunces', serif;font-weight:500;font-size:22px;margin:0 0 14px;line-height:1.35;}
  p{font-size:13.5px;color:var(--ink-dim);line-height:1.6;margin:0 0 18px;}
  button, a.btn{width:100%;display:block;text-align:center;padding:12px;border-radius:9px;border:none;
    background:var(--gold);color:#16233F;font-weight:700;font-size:14px;cursor:pointer;
    font-family:inherit;text-decoration:none;box-sizing:border-box;}
  button:hover, a.btn:hover{background:var(--gold-soft);}
  .note{font-size:12px;color:var(--ink-faint);margin-top:16px;line-height:1.6;}
</style></head><body>${bodyHtml}</body></html>`;
}

function htmlBlockedPage(lastSeenMinutesAgo) {
  const body = `<div class="card">
    <div class="eyebrow">Perumus Visi, Misi, dan Tujuan</div>
    <h1>Akun ini sedang aktif di perangkat lain</h1>
    <p>Akun Anda terdaftar sedang digunakan di perangkat/peramban lain sekitar
    ${lastSeenMinutesAgo} menit yang lalu. Untuk menjaga keamanan, satu akun hanya boleh
    aktif di satu perangkat pada satu waktu.</p>
    <div class="note">Ikatan tidak akan lepas dengan sendirinya. Hubungi admin untuk
    melepas ikatan perangkat ini bila diperlukan.</div>
  </div>`;
  return new Response(pageShell("Perangkat Lain Sedang Aktif", body), {
    status: 409,
    headers: { "Content-Type": "text/html; charset=utf-8" }
  });
}

/* ---------------- Verifikasi JWT Cloudflare Access ---------------- */

async function verifyAccessJwt(request, env) {
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) {
    // Mode pengembangan lokal / belum dikonfigurasi — TIDAK AMAN untuk production.
    return { email: request.headers.get("Cf-Access-Authenticated-User-Email") || "dev-mode@local" };
  }

  const token = request.headers.get("Cf-Access-Jwt-Assertion");
  if (!token) return null;

  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [headerB64, payloadB64, signatureB64] = parts;

  let header, payload;
  try {
    header = JSON.parse(new TextDecoder().decode(base64UrlDecode(headerB64)));
    payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(payloadB64)));
  } catch (_e) {
    return null;
  }

  if (!payload.aud || !payload.aud.includes(env.ACCESS_AUD)) return null;
  if (payload.exp && Date.now() / 1000 > payload.exp) return null;

  const certsUrl = `https://${env.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`;
  const certsRes = await fetch(certsUrl);
  if (!certsRes.ok) return null;
  const certs = await certsRes.json();
  const jwk = (certs.keys || []).find((k) => k.kid === header.kid);
  if (!jwk) return null;

  try {
    const cryptoKey = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"]
    );
    const signature = base64UrlDecode(signatureB64);
    const signedData = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
    const valid = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", cryptoKey, signature, signedData);
    if (!valid) return null;
  } catch (_e) {
    return null;
  }

  return { email: payload.email || request.headers.get("Cf-Access-Authenticated-User-Email") };
}

function base64UrlDecode(str) {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/* ---------------- Proxy Anthropic API ---------------- */

async function handleClaude(request, env) {
  if (request.method !== "POST") {
    return json({ error: { message: "Metode tidak diizinkan. Gunakan POST." } }, 405);
  }

  const apiKey = env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return json(
      { error: { message: "ANTHROPIC_API_KEY belum diatur di Cloudflare. Tambahkan di Settings → Variables and Secrets." } },
      500
    );
  }

  let body;
  try {
    body = await request.json();
  } catch (_e) {
    return json({ error: { message: "Body permintaan bukan JSON yang valid." } }, 400);
  }

  const { system, messages } = body || {};

  if (!Array.isArray(messages) || messages.length === 0) {
    return json({ error: { message: "Field 'messages' wajib diisi." } }, 400);
  }

  const totalChars =
    (typeof system === "string" ? system.length : 0) +
    messages.reduce((n, m) => n + (typeof m.content === "string" ? m.content.length : 0), 0);

  if (totalChars > MAX_INPUT_CHARS) {
    return json({ error: { message: "Permintaan terlalu panjang." } }, 400);
  }

  try {
    const upstream = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01"
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: MAX_TOKENS,
        system: typeof system === "string" ? system : undefined,
        messages
      })
    });

    const data = await upstream.json();
    return json(data, upstream.status);
  } catch (err) {
    return json({ error: { message: "Gagal menghubungi server Anthropic. Coba lagi sesaat lagi." } }, 502);
  }
}

function json(obj, status) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "Content-Type": "application/json" }
  });
}
