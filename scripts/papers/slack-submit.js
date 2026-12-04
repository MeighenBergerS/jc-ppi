/* ============================================================
   scripts/papers/slack-submit.js — Papers brought in Slack
   ============================================================
   The pure part of the Slack submissions (slack-submissions.js
   runs them): reading a channel message that starts with
   "Submit", and writing the paper issue and the bot's replies.
   A message counts when its first word is "Submit" (any case,
   optionally followed by ":" or "-"); the first arXiv ID or link
   in it is the paper, and the rest of the text is the reason.
   ============================================================ */

import { FIELDS, cleanArxivId, safeText } from './lib.js';

const TRIGGER = /^\s*submit\b[\s:–—-]*/i;
// A new-style ID, optionally versioned, or an old-style one, alone or in an arXiv link
const ARXIV_RE =
  /(?:https?:\/\/)?(?:www\.)?(?:arxiv\.org\/(?:abs|pdf)\/)?(\d{3,4}\.\d{4,5}(?:v\d+)?|[a-z-]+(?:\.[A-Z]{2})?\/\d{7}(?:v\d+)?)(?:\.pdf)?/i;

/** The hidden marker in a Slack paper's issue, naming its message. */
export const slackMarker = (channel, ts) => `<!-- jc-ppi:slack ${channel}:${ts} -->`;

/**
 * A Slack message's text as plain text: links as their address, mentions
 * and channel names dropped to their label, and Slack's escapes undone.
 * @param {string} text - Slack "mrkdwn" text.
 */
export function slackText(text) {
  return (text ?? '')
    .replace(/<(https?:[^|>]+)(?:\|[^>]*)?>/g, '$1') // <url|label> → url
    .replace(/<[@#!][^|>]*\|([^>]*)>/g, '$1') // <@U1|name>, <#C1|chan> → label
    .replace(/<[@#!][^>]*>/g, '') // bare mentions
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/**
 * A "Submit" message's paper: { arxiv, why }, with arxiv null when the
 * message has no arXiv ID; or null when the message isn't a submission.
 * @param {string} text - The message's Slack text.
 */
export function parseSubmission(text) {
  const plain = slackText(text);
  const trigger = plain.match(TRIGGER);
  if (!trigger) return null;
  const rest = plain.slice(trigger[0].length);
  const m = rest.match(ARXIV_RE);
  if (!m) return { arxiv: null, why: rest.trim() };
  const arxiv = cleanArxivId(m[1]);
  if (!arxiv) return { arxiv: null, why: rest.trim() };
  const why = (rest.slice(0, m.index) + ' ' + rest.slice(m.index + m[0].length))
    .replace(/^[\s:–—,-]+|[\s–—,-]+$/g, '')
    .replace(/[ \t]+/g, ' ')
    .trim();
  return { arxiv, why };
}

/** External text made safe for an issue body: no HTML, no @mentions, no form headings. */
function _safe(text) {
  return safeText(text).replace(/^(\s*)#/gm, '$1\\#');
}

/**
 * The issue body for a Slack paper, in the paper form's layout.
 * @param {{arxiv: string, why: string, name: string, channel: string, ts: string}} paper
 */
export function slackIssueBody({ arxiv, why, name, channel, ts }) {
  return [
    slackMarker(channel, ts),
    // Before the first heading, so the form parser ignores it
    '<sub>Brought in Slack.</sub>',
    '',
    `### ${FIELDS.arxiv}`,
    '',
    arxiv,
    '',
    `### ${FIELDS.why}`,
    '',
    _safe(why) || '_No response_',
    '',
    `### ${FIELDS.name}`,
    '',
    _safe(name),
    '',
  ].join('\n');
}

/** The bot's thread reply for a paper it has added. */
export function addedReply(arxiv, url) {
  return `Thanks! arXiv:${arxiv} is on the list: ${url}\nA 👍 on your message above (or on the issue) is a vote.`;
}

/** The bot's thread reply for a "Submit" without an arXiv ID. */
export const NO_ID_REPLY =
  "I couldn't find an arXiv ID in that. Try `Submit 2611.12345 why you'd like to discuss it` " +
  '(an arXiv link works too).';

/**
 * True when the bot has already handled this message: it reacted with
 * ✅ (added) or ❓ (no arXiv ID).
 * @param {{reactions?: {name: string, users?: string[]}[]}} message
 * @param {string} botUser - The bot's Slack user ID.
 */
export function alreadyHandled(message, botUser) {
  return (message.reactions ?? []).some(
    (r) => ['white_check_mark', 'question'].includes(r.name) && (r.users ?? []).includes(botUser)
  );
}

/**
 * The name to show for a Slack user: their real name (the site shows first
 * names from it), else their display name, else "Slack member".
 * @param {{profile?: {display_name?: string, real_name?: string}, real_name?: string}} user
 */
export function slackName(user) {
  const name =
    user?.profile?.real_name?.trim() ||
    user?.real_name?.trim() ||
    user?.profile?.display_name?.trim();
  return (name || 'Slack member').slice(0, 80);
}
