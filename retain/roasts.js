// Local templates keep interest-based nudges off the network.
(() => {
  const general = [
    ['You opened {s} for one thing. The feed heard “open a franchise.”', 'The thumb has logged in. The brain is still at the sign-in screen.', 'One quick scroll. A bold claim from a website with no last page.', 'The feed has a plan for your next ten minutes. Do you?'],
    ['{m} minutes in. The plot is still “someone posted.”', 'You came to check one thing. That thing has acquired a sequel.', '{s} has shown you twelve opinions and zero instructions. Impressive efficiency.', 'Your thumb is doing reps. Your brain is waiting for its turn.'],
    ['{m} minutes here is enough time to watch a lesson and try the first step.', 'We are deep into the documentary titled “One More Post.”', 'You could have made a rough first draft by now. The feed made three more feeds.', '{s} is excellent at making time travel forward. The trick is remembering where it went.'],
    ['The scroll has had {m} minutes of rehearsal. Give your next lesson one take.', 'At {m} minutes, “quick break” has earned a season renewal.', 'You’ve given {s} a full episode. Give your own project the trailer cut.', '{s} has clocked {m} minutes. Ask it to invoice itself.']
  ];
  const periods = [
    ['The tabs can clock out too. It’s {t}.', '{t} is a suspiciously ambitious time to catch up on everything.'],
    ['The day just opened. {s} already wants a keynote slot.', 'Your first tab of the morning is auditioning to become your whole morning.'],
    ['A lunch break can have a closing scene.', 'The day has a second half. Strong chance it has better material than this feed.'],
    ['The evening still has room for one small lesson.', 'The feed can keep going all night. Your next step can take five minutes.']
  ];
  const personal = [
    ['“{i}” is still on your list. The feed’s entire syllabus is “keep scrolling.”', 'You wanted to learn “{i}.” This is the longest possible detour to the first example.', '“{i}” has a beginning and an end. That alone makes it more interesting than this feed.'],
    ['{m} minutes here. You could already be trying your first example in “{i}.”', 'The feed gave you somebody else’s highlight reel. “{i}” gives you something to make.', 'Your “{i}” lesson is the tab with an actual stopping point.'],
    ['Here is the plot twist. The {m} minutes were yours. Use the next five on “{i}.”', 'At {m} minutes, the scroll qualifies as a course. The certificate just says “continued.” Try “{i}.”', 'The useful recap of this session is one line. “{i}” is still waiting.']
  ];
  const niches = [
    [/film|camera|photo|cinema|video|editing|animation|motion|lighting/i, 'Cut the scrolling montage. The next shot is “{i}.”'],
    [/python|javascript|coding|web|data|automation|(^|\W)ai(\W|$)/i, 'The scroll is an infinite loop. Break it and try one real example in “{i}.”'],
    [/design|figma|typography|drawing|graphic/i, 'If your afternoon had a layout, the feed would be way over its allotted space. Make room for “{i}.”'],
    [/language|pronunciation|grammar|spanish|english|hindi/i, 'Fluency in scrolling is already on the résumé. Try one sentence from “{i}.”'],
    [/music|guitar|piano|sound|audio|singing/i, 'That was a long vamp. Take it from the top with one exercise in “{i}.”']
  ];

  function line({ site, seconds, now = new Date(), interests = [] }) {
    const minutes = Math.floor(seconds / 60);
    const step = Math.floor(seconds / 15);
    const hour = now.getHours();
    const phase = hour < 5 || hour >= 23 ? 0 : hour < 12 ? 1 : hour < 18 ? 2 : 3;
    const tier = minutes >= 30 ? 3 : minutes >= 10 ? 2 : minutes >= 2 ? 1 : 0;
    const seed = now.getFullYear() + now.getMonth() * 29 + now.getDate() + [...site].reduce((s, c) => s + c.charCodeAt(0), 0);
    const candidates = [...general[tier], ...periods[phase]];
    const topic = interests.length ? interests[(seed + Math.floor(step / 2)) % interests.length] : '';
    if (topic) {
      const group = personal[Math.min(tier, 2)];
      const joke = niches.find(([pattern]) => pattern.test(topic))?.[1];
      // Alternate a personal nudge with a site/time line, including the first visit.
      if (step % 2 === 0) candidates.splice(0, candidates.length, ...group, ...(joke ? [joke] : []));
    }
    const template = candidates[((topic ? Math.floor(step / 2) : step) + seed) % candidates.length];
    const values = { m: minutes, s: site, i: topic, t: now.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) };
    return template.replace(/\{([msit])\}/g, (_, key) => values[key]);
  }

  globalThis.retainRoast = { line };
})();
