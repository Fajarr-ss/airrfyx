export default async function handler(req, res) {
  const id = (req.query.id || '').trim();

  if (!id || !/^[\w-]{11}$/.test(id)) {
    return res.status(400).json({ error: 'Parameter id video tidak valid.' });
  }

  try {
    const source = await resolveAudioSource(id, req.headers.range);

    if (!source) {
      return res.status(404).json({ error: 'Stream audio tidak ditemukan.' });
    }

    // Opsi 1: Redirect langsung ke direct audio URL (paling hemat resource & aman dari limit 4.5MB Vercel)
    if (source.redirectUrl) {
      res.setHeader('Cache-Control', 'no-store');
      return res.redirect(302, source.redirectUrl);
    }

    // Opsi 2: Proxy/pipe stream (mendukung Range request agar seek/geser durasi di <audio> jalan)
    if (source.upstreamResponse) {
      const upstream = source.upstreamResponse;
      res.status(upstream.status);

      const passHeaders = ['content-type', 'content-length', 'content-range', 'accept-ranges'];
      passHeaders.forEach((h) => {
        const val = upstream.headers.get(h);
        if (val) res.setHeader(h, val);
      });

      if (!upstream.headers.get('content-type')) {
        res.setHeader('Content-Type', 'audio/mp4');
      }

      const reader = upstream.body?.getReader();
      if (!reader) return res.end();

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        res.write(Buffer.from(value));
      }
      return res.end();
    }

    return res.status(502).json({ error: 'Format sumber audio tidak didukung.' });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Gagal memproses stream audio.' });
  }
}

/**
 * Hubungkan fungsi ini dengan layanan/resolver sumber audio lo.
 * Return:
 * - { redirectUrl: 'https://...' }  -> Disarankan di Vercel
 * - atau { upstreamResponse: Response }
 */
async function resolveAudioSource(videoId, rangeHeader) {
  const resolverBase = process.env.AUDIO_RESOLVER_URL;
  if (!resolverBase) {
    throw new Error('AUDIO_RESOLVER_URL belum diatur di Environment Variables Vercel.');
  }

  const target = new URL(resolverBase);
  target.searchParams.set('id', videoId);

  const headers = {};
  if (rangeHeader) headers['Range'] = rangeHeader;

  const upstreamResponse = await fetch(target.toString(), { headers });
  if (!upstreamResponse.ok && upstreamResponse.status !== 206) {
    return null;
  }

  return { upstreamResponse };
}
