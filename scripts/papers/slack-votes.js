/* ============================================================
   scripts/papers/slack-votes.js — 👍 votes from Slack
   ============================================================
   Every paper has one message in the club's Slack channel: the
   member's own "Submit …" message for a paper brought in Slack
   (its issue body names it, slackMarker()), or the bot's
   announcement for a paper from GitHub or email, which the paper
   bot posts once the paper is approved (enrich.js) and which
   links the issue. A 👍 on that message, in any skin tone, is a
   vote, added to the issue's 👍 (build-csv.js, meeting-post.js).
   The bot's own reactions don't count.

   Only papers suggested from ANNOUNCE_FROM on are announced: the
   feature started then, and earlier weeks are closed anyway.
   ============================================================ */

import { LABELS, parseImported } from './lib.js';
import { slackEscape } from './slack.js';

/** When announcements started: papers suggested earlier get none. */
export const ANNOUNCE_FROM = '2026-12-05T00:00:00Z';
/** How the bot's announcements start, so they can be found again. */
export const ANNOUNCE_PREFIX = '📄 *New paper:*';
/** The bot's comment on an issue it has announced. */
export const ANNOUNCED_MARKER = '<!-- jc-ppi:slack-announced -->';

const SLACK_BODY_RE = /<!-- jc-ppi:slack ([CG][A-Z0-9]+):(\d+\.\d+) -->/;
const MAX_WHY = 300;

/**
 * The Slack message of a paper brought in Slack, from its issue body:
 * { channel, ts }, or null for other issues.
 * @param {string} body - The issue body.
 */
export function slackMessageOf(body) {
  const m = (body ?? '').match(SLACK_BODY_RE);
  return m ? { channel: m[1], ts: m[2] } : null;
}

/**
 * True when the paper bot should announce this issue in Slack: an approved,
 * open paper from GitHub or email (not Slack, not imported), suggested since
 * ANNOUNCE_FROM, with a title, and not announced yet.
 * @param {object} issue - The GitHub issue.
 * @param {{body?: string}[]} comments - Its comments.
 * @param {boolean} hasTitle - The paper was found on INSPIRE or arXiv.
 */
export function shouldAnnounce(issue, comments, hasTitle) {
  const labels = new Set(issue.labels.map((l) => (typeof l === 'string' ? l : l.name)));
  return (
    hasTitle &&
    issue.state === 'open' &&
    labels.has(LABELS.paper) &&
    !labels.has(LABELS.trending) &&
    !labels.has(LABELS.needsApproval) &&
    !labels.has(LABELS.imported) &&
    !parseImported(issue.body) &&
    !slackMessageOf(issue.body) &&
    new Date(issue.created_at) >= new Date(ANNOUNCE_FROM) &&
    !comments.some((c) => c.body?.startsWith(ANNOUNCED_MARKER))
  );
}

/**
 * The bot's announcement of a paper (Slack mrkdwn). Every piece of text
 * comes from issues or INSPIRE, so it is escaped.
 * @param {{url: string, title: string, arxivId: string, name: string, why?: string}} paper
 */
export function announcementText({ url, title, arxivId, name, why = '' }) {
  const lines = [
    `${ANNOUNCE_PREFIX} <${url}|${slackEscape(title).replace(/\|/g, '¦')}> (arXiv:${slackEscape(arxivId)})`,
    `Suggested by ${slackEscape(name)}`,
  ];
  const reason = why.trim().replace(/\s+/g, ' ');
  if (reason) {
    const short = reason.length > MAX_WHY ? reason.slice(0, MAX_WHY - 1) + '…' : reason;
    lines.push(`> ${slackEscape(short)}`);
  }
  lines.push('👍 this message (or the issue) to vote.');
  return lines.join('\n');
}

/** The comment the bot leaves on an issue it has announced. */
export function announcedComment() {
  return `${ANNOUNCED_MARKER}\nAnnounced in the Slack channel: a 👍 there counts as a vote too.`;
}

/**
 * The issue number an announcement links to, or null when the message
 * isn't one of the bot's announcements for this repository.
 * @param {{text?: string, user?: string}} message
 * @param {string} botUser - The bot's Slack user ID.
 * @param {string} repo - "owner/name".
 */
export function announcedIssue(message, botUser, repo) {
  if (message.user !== botUser || !message.text?.startsWith(ANNOUNCE_PREFIX)) return null;
  const escaped = repo.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = message.text.match(new RegExp(`https://github\\.com/${escaped}/issues/(\\d+)`));
  return m ? Number(m[1]) : null;
}

/**
 * The 👍 votes on a message: the people who reacted 👍 in any skin tone,
 * each once, without the bot.
 * @param {{reactions?: {name: string, users?: string[], count?: number}[]}} message
 * @param {string} botUser
 */
export function thumbsUp(message, botUser) {
  const people = new Set();
  let unlisted = 0; // Slack lists only the first users of a busy reaction
  for (const r of message.reactions ?? []) {
    if (!/^(\+1|thumbsup)(::skin-tone-\d)?$/.test(r.name)) continue;
    const users = r.users ?? [];
    for (const u of users) if (u !== botUser) people.add(u);
    unlisted += Math.max(0, (r.count ?? users.length) - users.length);
  }
  return people.size + unlisted;
}

/**
 * Slack 👍 votes per issue number, from the channel's messages.
 * @param {object[]} messages - conversations.history messages of the channel.
 * @param {object[]} issues - The paper issues.
 * @param {{channel: string, botUser: string, repo: string}} where
 * @returns {Map<number, number>}
 */
export function slackVoteCounts(messages, issues, { channel, botUser, repo }) {
  const byTs = new Map(messages.map((m) => [m.ts, m]));
  const votes = new Map();
  const add = (number, n) => n && votes.set(number, (votes.get(number) ?? 0) + n);
  for (const issue of issues) {
    const own = slackMessageOf(issue.body);
    if (own?.channel === channel && byTs.has(own.ts)) {
      add(issue.number, thumbsUp(byTs.get(own.ts), botUser));
    }
  }
  const numbers = new Set(issues.map((i) => i.number));
  for (const m of messages) {
    const number = announcedIssue(m, botUser, repo);
    if (number && numbers.has(number)) add(number, thumbsUp(m, botUser));
  }
  return votes;
}

/**
 * Reads the channel and counts its 👍 votes per issue number. Returns an
 * empty map, and says why in the log, when Slack can't be read.
 * @param {(method: string, params?: object) => Promise<object>} slack - slackClient().
 * @param {string} channel
 * @param {object[]} issues - The paper issues.
 * @param {string} repo - "owner/name".
 * @returns {Promise<Map<number, number>>}
 */
export async function fetchSlackVotes(slack, channel, issues, repo) {
  try {
    const { user_id: botUser } = await slack('auth.test');
    const oldest = String(new Date(ANNOUNCE_FROM).getTime() / 1000 - 7 * 86400);
    const messages = [];
    let cursor = '';
    do {
      const page = await slack('conversations.history', {
        channel,
        oldest,
        limit: 200,
        ...(cursor ? { cursor } : {}),
      });
      messages.push(...(page.messages ?? []));
      cursor = page.response_metadata?.next_cursor ?? '';
    } while (cursor);
    return slackVoteCounts(messages, issues, { channel, botUser, repo });
  } catch (err) {
    console.error(`Slack unavailable, so GitHub votes only: ${err.message}`);
    return new Map();
  }
}
