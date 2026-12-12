# Retain — tracked learning for YouTube

A Chrome extension that sits in the side panel while you watch YouTube, HackerTube, or any site that embeds the YouTube player.

## Install
1. Unzip this folder somewhere permanent.
2. Open `chrome://extensions`, turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick the unzipped `retain` folder.
4. Open a video on YouTube or hackertube.org. The Retain panel appears on the page, at the top of the column next to the player. Clicking the toolbar icon opens the same panel in Chrome's side panel.
5. For AI-assisted transcript reviews and recaps, open ⚙, choose a provider, and paste its API key.

On first use, Retain asks what you want to learn in the toolbar panel and offers setup on YouTube Home. Pick starter topics, type your own, or submit a YouTube lesson to check. Feed setup and transcript checks can start without an AI key. The first cards appear as their transcripts pass review.

## How it works
- **Feed**: resume unfinished lessons, see next chapters from playlists and plans, and find lessons across up to eight of your interests. Retain searches with multiple queries and checks candidate transcripts before showing lessons. The feed fills as the checks finish. Use **Show more** to browse the verified results and **Find more lessons** to search and check additional candidates. Open **Transcript checked** on a card to jump to the evidence, or use **Not learning** to correct a misclassification. **Edit interests** lets you follow or mute topics.
- **Library**: Retain identifies music from the player's metadata and uses rules or your configured AI to classify other videos after 10 seconds of playback. Learning videos are tracked automatically and land in the Inbox track. Make tracks (learning paths) and move videos into them from the Now tab, or add videos by pasting links.
- **Now**: "Build structure" reads the transcript and gives you the outline, key terms in plain words and checkpoints before you watch. The video pauses at each checkpoint for two questions. "Simplify" explains a word or the last minute. "Explain it back" grades what you wrote against the transcript.
- **Review**: In Now, select **Take timestamped note** to save the moment you’re watching. Add a recall question to turn the note into a card. In **Review → Practice**, try answering before you reveal the note. **Again in 10 min** brings the card back later the same day. **Remembered** schedules it at increasing intervals from one day to 30 days. In **Review → Notes**, search, edit, jump to the saved timestamp, or export all notes as Markdown.
- **Recap**: At the end of a learning video, Now opens a timestamped checklist with questions and answer keys grounded in the lesson. It flags nearby missed checkpoints and sections you skipped. Revisit a timestamp or mark an idea as understood.
- **Stats**: learning time, streak, understanding, focus (learning vs drift), per-track standing.

## What is offline
All tracking (watch time, coverage, quiz results, scores, stats), notes, review schedules and learning interests are stored in this browser with `chrome.storage.local` and included in the JSON backup in Settings. The feed and recall practice work without an AI key. Feed discovery sends topic searches to YouTube without account cookies and can be turned off in Settings. The AI features send data such as the video transcript and what you type into their fields to the provider you set. Structure and checkpoints are saved after the first build, so quizzes on a prepared video need no further AI calls.

Retain uses saved transcripts first. Otherwise, it reads YouTube’s transcript in a muted background tab and closes the tab afterwards. A configured AI provider receives selected transcript excerpts and the learning requirement for a semantic check. Without an AI key, Retain checks for repeated topical instruction locally and builds recap prompts from prepared checkpoints or transcript excerpts. Videos with insufficient transcript evidence stay out of the feed.

## Browsing context and interests

The panel identifies the current kind of site from the tab URL and common page-title cues. On YouTube it also shows the detected media category, and it can report audio playing in another tab. The interest model combines followed topics, Tutor goals, library tracks, recent lessons and broad topics inferred after time on recognized learning or reference sites. For study-site signals it saves the topic and date. Page addresses and page titles from those sites are used locally for detection.

## Definitions
- **Learning time**: seconds a library video was actually playing in a visible tab. Ads and paused time are not counted.
- **Drift**: time on videos judged not to be learning, plus time with Instagram, Facebook, X, TikTok or Reddit open and focused. Recognized music listening stays outside learning time and drift.
- **Ugly mode**: on those five sites the page turns grey, colour brush strokes sweep in periodically, and a roast card rotates as your focused time builds. Lines change with the time of day and can mention an interest you follow or study. The lines are chosen locally. The strokes are skipped if your system asks for reduced motion. Direct messages are left alone. Switch it per site in Settings.
- **Covered**: share of the video's length you have actually played (10-second buckets), so skipping ahead does not count.
- **Understanding**: 60% checkpoint score + 40% explain-back score (or whichever exists).
- **Understood**: 90%+ covered and understanding 70%+.

## AI providers

Settings → Provider: Anthropic, Google Gemini, Meta Muse (paste your Meta Model API key; default model `muse-spark-1.3`) or any OpenAI-compatible endpoint (OpenAI, OpenRouter).

To opt in to Meta’s discounted Contributor mode, select Meta Muse, enter `muse-spark-1.3-contributor` in Model, and save. Meta may use Contributor requests and responses to train future models.

## Using your own ChatGPT / Claude / Gemini
The "↗" buttons open your own AI in a normal tab with the question ready (copied to the clipboard, and pre-filled where the site supports it). For the structure, the button copies the prompt; paste the AI's answer back into the panel and press Import. Nothing is automated inside those sites.

## Memory
Retain keeps one small entry per word or phrase it has suggested: whether you needed the meaning, said you know it, or saw it three times without needing it. Known words stop being suggested, words you needed before are flagged and sent to the AI so it explains them with more care, and your level (from how often you need help) decides how many suggestions you get. Pace (usual speed, rewinds) is worked out from the watch data. The memory is capped at 2,500 entries, and transcripts are kept for the latest 30 videos only. Optional: back the memory up to your Google account through Chrome sync (Settings).

## Plain thumbnails
On YouTube every thumbnail (home, search, sidebar, end-of-video cards, Shorts shelves) is swapped for a frame YouTube generates from the video itself (auto frame 2) instead of the uploader's picture. Shorts use their own auto frame. Switch it off in Settings.


## What counts as learning
After 10 seconds of playback Retain sends the title, channel, YouTube category, length and the short description to your AI and asks whether the video teaches something. Trailers, music, clips, vlogs and the like are not added to the library and count as drift; the Now tab says why and has a "Count it as learning anyway" button. Obvious cases (Music category, "Official Trailer") are decided without an AI call. With no AI key, a simpler rule on category and title words is used. Videos in a Tutor plan always count. Verdicts are remembered per video.

Entertainment such as shows, cartoons, serials, kids content, songs and trailers (Chhota Bheem, TMKOC) is always drift, and when the AI is unsure it says "not learning". Use "Not learning" or "Count it" on the Now page to correct a video.

## Tutor
Open the Tutor tab, say what you want to learn, your level and minutes a day. Your AI designs a 4 to 7 module curriculum, Retain searches YouTube for each module, and your AI picks 1 to 3 videos per module from the results. The plan's videos go into your library as a "Plan: ..." track, with progress and a "Next up" card. The AI judges videos by title, channel, length, view count and age; it does not watch them. Searches run through youtube.com from your browser, so they may show in your YouTube search history.

## YouTube clean-up
- **No Shorts**: Shorts shelves, results, the sidebar entry and the channel tab are hidden, and a `/shorts/` link opens as a normal video.
- **Learning feed on YouTube Home**: enable it from the YouTube top bar, the panel header, or Settings. YouTube Home shows your personalized feed, and confirmed study videos get one next-step card below Retain. Search and subscriptions remain reachable. The top-bar **YouTube Home** button restores the standard home feed.
- **Plain titles**: clickbait titles are cleaned at once by simple rules (no emoji, no shouting), then replaced by a title your AI writes from the video's description. Hover a title to see the original. This is the heavy feature: each new video costs about 0.8 MB of download to read its description, and 8 titles share one AI call. Titles are cached, and only videos that scroll into view are processed. Switch it off in Settings if your free AI quota runs out.


## Look and motion
The panel uses a calm editorial style (paper background, serif headings, hairline dividers, one accent colour, light and dark). Motion comes from the `motion` library (v14), bundled into `motion-lib.js`: springs on tab changes, staggered section entrances, progress bars that fill in, a sliding tab underline and a small press squeeze on buttons. All of it is skipped when your system asks for reduced motion. To rebuild the bundle: `npm i motion esbuild`, then bundle an entry that sets `window.Motion = { animate, stagger, spring, press }` as an IIFE.
