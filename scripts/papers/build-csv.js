/* ============================================================
   scripts/papers/build-csv.js — The site's data, from issues
   ============================================================
   Writes every approved paper issue to data/papers.csv and the
   newest Trending issue to data/trending.csv (see COL and
   COL_TREND in site/assets/js/config.js). Run by deploy-pages.yml
   before each deploy.

   Votes are each issue's 👍, plus the 👍 on its Slack message
   (slack-votes.js) when SLACK_VOTES is "on".

   Usage: node scripts/papers/build-csv.js <papers.csv> <trending.csv>
   Environment: GITHUB_REPOSITORY (default CONFIG.issuesRepo),
   GITHUB_TOKEN (optional locally; raises the API rate limit),
   SLACK_VOTES, SLACK_BOT_TOKEN, SLACK_CHANNEL (optional).
   ============================================================ */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { CONFIG } from '../../site/assets/js/config.js';
import { LABELS, issuesToRows, toCsv, github, fetchProfileNames } from './lib.js';
import { parseTrendingIssue, trendingToRows } from './trending.js';
import { slackClient } from './slack-api.js';
import { fetchSlackVotes } from './slack-votes.js';

const [out, trendingOut] = process.argv.slice(2);
if (!out || !trendingOut) {
  console.error('Usage: node scripts/papers/build-csv.js <papers.csv> <trending.csv>');
  process.exit(1);
}
const write = (path, text) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};

const repo = process.env.GITHUB_REPOSITORY || CONFIG.issuesRepo;
const api = github(process.env.GITHUB_TOKEN, repo);
const issues = await api.paginate(`/issues?labels=${LABELS.paper}&state=all`);

const { SLACK_VOTES, SLACK_BOT_TOKEN, SLACK_CHANNEL } = process.env;
const slackVotes =
  SLACK_VOTES === 'on' && SLACK_BOT_TOKEN && SLACK_CHANNEL
    ? await fetchSlackVotes(slackClient(SLACK_BOT_TOKEN), SLACK_CHANNEL, issues, repo)
    : new Map();
const rows = issuesToRows(issues, await fetchProfileNames(api, issues), slackVotes);

write(out, toCsv(rows));
const fromSlack = [...slackVotes.values()].reduce((a, b) => a + b, 0);
console.log(
  `Wrote ${rows.length} papers from ${issues.length} issues to ${out} ` +
    `(${fromSlack} vote${fromSlack === 1 ? '' : 's'} from Slack)`
);

// The newest Trending issue, open or closed.
const latest = issues
  .filter((i) => i.labels.some((l) => l.name === LABELS.trending))
  .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))[0];
const trendingRows = trendingToRows(parseTrendingIssue(latest?.body));
write(
  trendingOut,
  toCsv(trendingRows, [
    'Category',
    'Rank',
    'ArxivId',
    'Title',
    'Abstract',
    'Authors',
    'Affiliation',
    'Citations',
    'CitationsNoSelf',
  ])
);
console.log(
  `Wrote ${trendingRows.length} trending papers from ${latest ? `#${latest.number}` : 'no issue'} to ${trendingOut}`
);
