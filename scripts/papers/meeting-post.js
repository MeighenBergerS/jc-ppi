/* ============================================================
   scripts/papers/meeting-post.js — The post before the meeting
   ============================================================
   Run by .github/workflows/meeting-post.yml. Posts this week's
   papers (or that there are none) to the journal club's Slack
   channel CONFIG.meetingPost.minutesBefore minutes before the
   meeting starts, as the Slack bot.

   GitHub starts scheduled runs late, often by minutes, so the
   schedules start about half an hour early and a run waits here
   until the minute. Of the two schedules (one per daylight-saving
   state) the one that's too early skips, as does a run too late
   to matter; and a run posts only if the bot hasn't already
   posted today, so a late second run can't post twice.

   Environment:
     SLACK_BOT_TOKEN, SLACK_CHANNEL  The bot and the channel.
     SCHEDULE      The cron that started the run (empty for a manual run).
     MEETING_POST  "on" lets scheduled runs post; otherwise they print only.
     SLACK_VOTES   "on" adds the papers' 👍 in Slack to their votes.
     POST          "true" on a manual run posts now; otherwise it prints only.
     GITHUB_TOKEN, GITHUB_REPOSITORY  To read the paper issues.
   ============================================================ */

import { CONFIG, COL } from '../../site/assets/js/config.js';
import { meetingTime, shortNamer } from '../../site/assets/js/utils.js';
import { plainText } from '../../site/assets/js/mathtext.js';
import { LABELS, github, issuesToRows, fetchProfileNames, fetchInspire, sleep } from './lib.js';
import {
  meetingPapers,
  meetingPostTime,
  meetingPostPlan,
  buildMeetingPost,
  MEETING_POST_PREFIX,
} from './slack.js';
import { slackClient } from './slack-api.js';
import { fetchSlackVotes } from './slack-votes.js';

const scheduled = Boolean(process.env.SCHEDULE);
const post = scheduled ? process.env.MEETING_POST === 'on' : process.env.POST === 'true';
const token = process.env.SLACK_BOT_TOKEN ?? '';
const channel = process.env.SLACK_CHANNEL ?? '';

if (scheduled) {
  const at = meetingPostTime();
  const plan = meetingPostPlan(new Date(), at);
  if (plan.action === 'skip') {
    console.log(at ? "Not this schedule's turn, or too late to post." : 'Not a meeting day.');
    process.exit(0);
  }
  if (plan.action === 'wait') {
    console.log(`Waiting ${Math.round(plan.ms / 1000)} s until ${at.toISOString()}.`);
    await sleep(plan.ms);
  }
}

const repo = process.env.GITHUB_REPOSITORY || CONFIG.issuesRepo;
const api = github(process.env.GITHUB_TOKEN, repo);
const issues = await api.paginate(`/issues?labels=${LABELS.paper}&state=all`);
const slackVotes =
  process.env.SLACK_VOTES === 'on' && token && channel
    ? await fetchSlackVotes(slackClient(token), channel, issues, repo)
    : new Map();
const rows = issuesToRows(issues, await fetchProfileNames(api, issues), slackVotes);
const papers = meetingPapers(rows);

const titles = {};
try {
  for (const [id, meta] of await fetchInspire(papers.map((p) => p.arxivId).filter(Boolean))) {
    titles[id] = plainText(meta.title); // Slack shows no maths: \texttt{x} → x
  }
} catch (err) {
  console.error(`INSPIRE unavailable, so arXiv IDs instead of titles: ${err.message}`);
}

const text = buildMeetingPost({
  papers,
  titles,
  shortName: shortNamer(rows.map((r) => r[COL.name])),
  time: meetingTime(CONFIG),
  minutesBefore: CONFIG.meetingPost.minutesBefore,
});

if (!post) {
  console.log(`Not posting (${scheduled ? 'MEETING_POST is not "on"' : 'POST is not "true"'}):\n`);
  console.log(text);
  process.exit(0);
}
if (!token || !/^[CG][A-Z0-9]+$/.test(channel)) {
  console.error('Set the SLACK_BOT_TOKEN secret and the SLACK_CHANNEL variable (a channel ID).');
  process.exit(1);
}

const slack = slackClient(token);
if (scheduled) {
  // Already posted today? (A second, late run of the other schedule.)
  const { user_id: botUser } = await slack('auth.test');
  const since = String(Math.floor(Date.now() / 1000) - 6 * 3600);
  const { messages = [] } = await slack('conversations.history', { channel, oldest: since });
  if (messages.some((m) => m.user === botUser && m.text?.startsWith(MEETING_POST_PREFIX))) {
    console.log('Already posted today.');
    process.exit(0);
  }
}
await slack('chat.postMessage', { channel, text, unfurl_links: false, unfurl_media: false });
console.log(`Posted: ${papers.length} paper${papers.length === 1 ? '' : 's'}.`);
