export default async function handler(req, res) {
  const q = (req.query.q || '').trim();
  const channelId = (req.query.channelId || '').trim();
  const pageToken = (req.query.pageToken || '').trim();
  const apiKey = process.env.YOUTUBE_API_KEY;

  if (!apiKey) {
    return res.status(500).json({ error: 'YOUTUBE_API_KEY belum diatur di environment server.' });
  }

  if (!q && !channelId) {
    return res.status(400).json({ error: 'Parameter q atau channelId wajib diisi.' });
  }

  try {
    const url = new URL('https://www.googleapis.com/youtube/v3/search');
    url.searchParams.set('part', 'snippet');
    url.searchParams.set('maxResults', channelId ? '25' : '15');
    url.searchParams.set('key', apiKey);

    if (pageToken) {
      url.searchParams.set('pageToken', pageToken);
    }

    if (channelId) {
      url.searchParams.set('channelId', channelId);
      url.searchParams.set('type', 'video');
      url.searchParams.set('order', 'date');
    } else {
      url.searchParams.set('q', q);
      url.searchParams.set('type', 'video,channel');
      url.searchParams.set('videoCategoryId', '10');
    }

    const response = await fetch(url.toString());
    const data = await response.json();

    if (!response.ok) {
      return res.status(response.status).json({
        error: data?.error?.message || 'Gagal mengambil data dari YouTube API.'
      });
    }

    const items = (data.items || []).map((item) => {
      const isChannel = item.id?.kind === 'youtube#channel';
      return {
        kind: isChannel ? 'channel' : 'video',
        id: isChannel ? (item.id?.channelId || '') : (item.id?.videoId || ''),
        title: item.snippet?.title || '',
        channel: item.snippet?.channelTitle || '',
        channelId: item.snippet?.channelId || '',
        thumbnail: item.snippet?.thumbnails?.medium?.url || item.snippet?.thumbnails?.default?.url || ''
      };
    }).filter((item) => item.id);

    return res.status(200).json({
      items,
      nextPageToken: data.nextPageToken || ''
    });
  } catch (err) {
    return res.status(500).json({ error: err.message || 'Terjadi kesalahan pada server.' });
  }
}
