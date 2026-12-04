/* ============================================================
   scripts/papers/slack-submissions.js — Papers brought in Slack
   ============================================================
   Run by .github/workflows/slack-submissions.yml. Reads the last
   few days of the journal club's Slack channel and turns each
   top-level message starting with "Submit" (slack-submit.js) into
   a paper issue, approved: the workspace is the club. The bot
   replies in the message's thread with the issue and reacts ✅,
   which is also how it knows the message is done; a "Submit"
   without an arXiv ID gets ❓ and a hint. Then it starts the paper
   bot and a deploy, which issues opened by a workflow don't start.

   The Actions log is public, so this prints counts and issue
   numbers only, never names or message text.

   Environment:
     SLACK_BOT_TOKEN   The Slack app's bot token (secret).
     SLACK_CHANNEL     The channel's ID, e.g. C0123456789 (variable).
     DRY_RUN           "false" acts; otherwise it only counts.
     GITHUB_TOKEN, GITHUB_REPOSITORY  To open issues and start workflows.
   ============================================================ */

import { CONFIG } from '../../site/assets/js/config.js';
import { LABELS, github } from './lib.js';
import {
  parseSubmission,
  slackIssueBody,
  slackMarker,
  addedReply,
  NO_ID_REPLY,
  alreadyHandled,
  slackName,
} from './slack-submit.js';

const DAYS_BACK = 3;
const token = process.env.SLACK_BOT_TOKEN ?? '';
const channel = process.env.SLACK_CHANNEL ?? '';
const dryRun = process.env.DRY_RUN !== 'false';
if (!token || !/^[CG][A-Z0-9]+$/.test(channel)) {
  console.error('Set the SLACK_BOT_TOKEN secret and the SLACK_CHANNEL variable (a channel ID).');
  process.exit(1);
}

/**
 * Calls a Slack Web API method; throws on an error from Slack. Form-encoded,
 * which every method accepts (some read methods ignore JSON bodies).
 */
async function slack(method, params = {}) {
  const res = await fetch(`https://slack.com/api/${method}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8',
    },
    body: new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])),
  });
  const data = await res.json();
  if (!data.ok) throw new Error(`Slack ${method}: ${data.error}`);
  return data;
}

const api = github(process.env.GITHUB_TOKEN, process.env.GITHUB_REPOSITORY || CONFIG.issuesRepo);
const { user_id: botUser } = await slack('auth.test');
const oldest = String(Math.floor(Date.now() / 1000) - DAYS_BACK * 86400);
const { messages = [] } = await slack('conversations.history', { channel, oldest, limit: 200 });

// Top-level messages from people, starting with "Submit", not yet handled
const todo = messages
  .filter((m) => !m.subtype && !m.bot_id && m.user && (!m.thread_ts || m.thread_ts === m.ts))
  .map((m) => ({ m, paper: parseSubmission(m.text) }))
  .filter(({ m, paper }) => paper && !alreadyHandled(m, botUser))
  .reverse(); // oldest first

const opened = [];
let noId = 0;
let recent = null; // paper issues, fetched once if needed
for (const { m, paper } of todo) {
  if (!paper.arxiv) {
    noId++;
    if (dryRun) continue;
    await slack('chat.postMessage', { channel, thread_ts: m.ts, text: NO_ID_REPLY });
    await slack('reactions.add', { channel, timestamp: m.ts, name: 'question' });
    continue;
  }
  if (dryRun) {
    opened.push('(dry run)');
    continue;
  }
  // An earlier run may have opened the issue and stopped before reacting
  recent ??= await api.request('GET', `/issues?labels=${LABELS.paper}&state=all&per_page=100`);
  let issue = recent.find((i) => (i.body ?? '').includes(slackMarker(channel, m.ts)));
  if (!issue) {
    const { user } = await slack('users.info', { user: m.user });
    issue = await api.request('POST', '/issues', {
      title: `Paper: ${paper.arxiv}`,
      body: slackIssueBody({ ...paper, name: slackName(user), channel, ts: m.ts }),
      labels: [LABELS.paper],
    });
  }
  await slack('reactions.add', { channel, timestamp: m.ts, name: 'white_check_mark' });
  await slack('chat.postMessage', {
    channel,
    thread_ts: m.ts,
    text: addedReply(paper.arxiv, issue.html_url),
    unfurl_links: false,
  });
  opened.push(`#${issue.number}`);
}

console.log(
  `${messages.length} messages in the last ${DAYS_BACK} days: ` +
    `${opened.length} paper${opened.length === 1 ? '' : 's'}, ` +
    `${noId} "Submit" without an arXiv ID.`
);
if (dryRun) {
  console.log('Dry run (DRY_RUN is not "false"): nothing was changed.');
  process.exit(0);
}
if (opened.length) {
  console.log(`Opened: ${opened.join(', ')}`);
  // Issues opened with the workflow token start no workflows: start the
  // paper bot (title and details) and a deploy (the site) ourselves.
  for (const [workflow, inputs] of [
    ['papers.yml', { scope: 'open' }],
    ['deploy-pages.yml', {}],
  ]) {
    await api.request('POST', `/actions/workflows/${workflow}/dispatches`, { ref: 'main', inputs });
  }
}
