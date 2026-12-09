// Shared context rules. Site recognition only needs the current tab URL.
(() => {
  const groups = [
    ['audio', 'Music & audio', ['music.youtube.com', 'spotify.com', 'soundcloud.com', 'bandcamp.com', 'music.apple.com', 'audible.com', 'jiosaavn.com']],
    ['video', 'Video', ['youtube.com', 'youtu.be', 'youtube-nocookie.com', 'hackertube.org', 'vimeo.com']],
    ['learning', 'Learning', ['coursera.org', 'udemy.com', 'edx.org', 'khanacademy.org', 'codecademy.com', 'freecodecamp.org', 'linkedin.com/learning', 'skillshare.com']],
    ['reference', 'Reference', ['wikipedia.org', 'developer.mozilla.org', 'stackoverflow.com', 'learn.microsoft.com', 'docs.python.org', 'arxiv.org']],
    ['work', 'Work & creation', ['github.com', 'gitlab.com', 'docs.google.com', 'figma.com', 'notion.so', 'linear.app', 'chatgpt.com', 'claude.ai', 'gemini.google.com']],
    ['social', 'Social', ['instagram.com', 'facebook.com', 'reddit.com', 'tiktok.com', 'x.com', 'twitter.com', 'pinterest.com', 'linkedin.com']],
    ['news', 'News', ['bbc.com', 'bbc.co.uk', 'reuters.com', 'news.google.com', 'thehindu.com', 'indianexpress.com', 'apnews.com']],
    ['entertainment', 'Streaming', ['netflix.com', 'primevideo.com', 'twitch.tv', 'hotstar.com', 'disneyplus.com']],
    ['shopping', 'Shopping', ['amazon.com', 'amazon.in', 'flipkart.com', 'etsy.com', 'ebay.com', 'myntra.com']]
  ];
  const labels = { learning: 'Learning', music: 'Music', news: 'News', podcast: 'Podcast / interview', gaming: 'Gaming', entertainment: 'Entertainment', shorts: 'Shorts', unknown: 'Video' };
  const lessonTitle = /\b(tutorial|course|lecture|lessons?|explained|how to|how .{2,30} works|intro(?:duction)? to|learn|study guide|masterclass|workshop|walkthrough|for beginners|fundamentals|deep dive|from scratch|documentary)\b/i;
  const musicTitle = /official\s+(music|lyric|audio|visuali[sz]er)|\b(music|lyrics?|lyrical)\s+video\b|\((official video|official audio|lyrics?|audio|remix)\)|\b(lo[ -]?fi|playlist to study|audio jukebox|songs? playlist)\b/i;
  const entertainmentTitle = /\b(official trailer|teaser|reaction|vlog|prank|highlights?|full (?:movie|film|episode)|movie scene|cartoon|sitcom|gameplay)\b/i;
  const entertainmentSeries = /\b(taarak\s*mehta|ooltah\s*chashmah|tmkoc|tap[uoo]+\s*sena|chh?ota\s*bheem|peppa\s*pig|doraemon|shin[ -]?chan|cocomelon|motu\s*patlu|bigg\s*boss)\b/i;

  function entertainment({ title = '', channel = '' } = {}) {
    const format = entertainmentTitle.test(title);
    const series = entertainmentSeries.test(title + ' ' + channel);
    if (format && series) return true;
    const teaching = /\b(tutorial|course|lecture|lesson|masterclass|workshop|how to|breakdown|analysis)\b/i.test(title);
    return (format || series) && !teaching;
  }

  function site(raw, title = '') {
    let url;
    try { url = new URL(raw); } catch { return { kind: 'other', label: 'Current tab', host: '' }; }
    if (!['https:', 'http:'].includes(url.protocol)) return { kind: 'other', label: 'Browser page', host: '' };
    const host = url.hostname;
    const group = groups.find(([, , domains]) => domains.some(domain => {
      const [suffix, route] = domain.split('/');
      return (host === suffix || host.endsWith('.' + suffix)) && (!route || url.pathname === '/' + route || url.pathname.startsWith('/' + route + '/'));
    }));
    const id = host === 'www.youtube.com' && url.pathname === '/watch' ? url.searchParams.get('v') : null;
    const reference = /^(docs|developer|developers)\./.test(host) || /\b(api reference|developer documentation)\b/i.test(title);
    return { kind: group?.[0] || (reference ? 'reference' : 'other'), label: group?.[1] || (reference ? 'Reference' : 'Website'), known: !!group, host: host.replace(/^www\./, ''), id, embedded: host === 'hackertube.org' && url.pathname.startsWith('/watch/'), shorts: host === 'www.youtube.com' && url.pathname.startsWith('/shorts/') };
  }

  function video({ title = '', category = '', channel = '', desc = '', artist = false } = {}) {
    const cat = category.replace(/&amp;/g, '&').trim();
    const teaching = lessonTitle.test(title);
    const titleTrack = /^[^-–—|]+\s[-–—]\s.+\((?:official video|live performance|official visuali[sz]er)\)\s*$/i.test(title);
    const studioConcept = /\b(?:studio|concert|live)\s+(?:live\s+)?concept\b/i.test(title);
    const fanTrack = studioConcept && /\S\s[-–—]\s\S/.test(title) &&
      (/^fan[- ]made\b/i.test(title) || /\b(?:audio based on|remix|cover of|fan[- ]made (?:mix|arrangement))\b/i.test(desc));
    const catalogTrack = /^\s*provided to youtube by\b/i.test(desc) || /(?:vevo| - topic)$/i.test(channel.trim());
    if (!teaching && !entertainmentTitle.test(title) &&
        (musicTitle.test(title) || titleTrack || fanTrack || catalogTrack || artist || /^music$/i.test(cat))) return 'music';
    if (entertainment({ title, channel })) return 'entertainment';
    if (!teaching && (/^news & politics$/i.test(cat) || /\b(breaking news|news bulletin|news update)\b/i.test(title))) return 'news';
    if (!teaching && (/^gaming$/i.test(cat) || /\b(gameplay|let's play)\b/i.test(title))) return 'gaming';
    if (!teaching && (/\b(podcast|interview)\b/i.test(title))) return 'podcast';
    if (!teaching && /^(entertainment|comedy|film & animation|sports|shows|trailers|movies)$/i.test(cat)) return 'entertainment';
    if (teaching || /^(education|science & technology|howto & style)$/i.test(cat)) return 'learning';
    return 'unknown';
  }

  const topics = [
    ['AI filmmaking', /\b(ai (?:film|video|animation)|higgsfield|kling|veo|sora|seedance|runway gen|comfyui)\b/i],
    ['Video editing', /\b(video edit|davinci|premiere pro|final cut pro|color grading|colour grading|after effects)/i],
    ['Filmmaking', /\b(cinematograph|film ?making|storyboard|movie director|screenwrit|lighting setup)/i],
    ['Motion design', /\b(motion design|motion graphics|animation|blender|touchdesigner|unreal engine)\b/i],
    ['AI agents', /\b(ai agents?|agentic|mcp server|model context protocol|rag pipeline|llm agent)\b/i],
    ['Machine learning', /\b(machine learning|deep learning|neural networks?|transformers?|pytorch|tensorflow|llm|chatgpt)\b/i],
    ['Git & GitHub', /\b(github|gitlab|git|version control)\b/i],
    ['Web development', /\b(web development|javascript|typescript|react|next\.js|css|html|frontend|backend)\b/i],
    ['Python', /\b(python|django|fastapi|flask)\b/i],
    ['Data analysis', /\b(data analysis|data science|sql|pandas|statistics|excel|power bi)\b/i],
    ['Design', /\b(figma|typography|design system|graphic design|ui design|ux design|product design)\b/i],
    ['Music production', /\b(music production|ableton|logic pro|fl studio|sound design|music theory|guitar|piano|synthesis)\b/i],
    ['Personal finance', /\b(personal finance|investing|budgeting|index funds|financial planning)\b/i],
    ['Language learning', /\b(language learn|english grammar|english speaking|learn (french|spanish|japanese|korean|hindi)|pronunciation)\b/i],
    ['Mathematics', /\b(algebra|calculus|linear algebra|geometry|trigonometry|differential equations)\b/i],
    ['Physics', /\b(physics|mechanics|electricity|quantum|thermodynamics|astronomy)\b/i]
  ];
  const infer = text => topics.find(([, pattern]) => pattern.test(text))?.[0] || '';

  globalThis.rtContext = { site, video, entertainment, labels, infer, lessonTitle };
})();
