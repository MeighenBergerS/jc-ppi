/* ============================================================
   scripts/papers/slack.js — The weekly Slack reminder, as functions
   ============================================================
   Used by slack-reminder.js and meeting-post.js. Builds the
   Thursday reminder from this week's paper issues and the
   trending papers, and the post just before the meeting.
   ============================================================ */

import { CONFIG, COL } from '../../site/assets/js/config.js';
import { normalizeArxivId, stripVersion } from '../../site/assets/js/utils.js';
import { chicagoWallTime, weekStartDay } from './lib.js';

const isTrue = (v) => (v ?? '').trim().toUpperCase() === 'TRUE';

/** A row timestamp as a Date: imported Sheet format (Central wall clock) or ISO. */
export function rowTime(text) {
  const sheet = chicagoWallTime(text);
  return isNaN(sheet) ? new Date(text) : sheet;
}

/**
 * This week's approved, not-removed papers from rows in the Public tab format
 * (issuesToRows()). Oldest first.
 * @returns {{name, arxivId, votes}[]}
 */
export function thisWeekPapers(rows, now = new Date()) {
  const week = weekStartDay(now);
  return rows
    .filter((r) => r[COL.timestamp] && isTrue(r[COL.approved]) && !isTrue(r[COL.removed]))
    .map((r) => ({ r, t: rowTime(r[COL.timestamp].trim()) }))
    .filter(({ t }) => !isNaN(t) && weekStartDay(t) === week)
    .sort((a, b) => a.t - b.t)
    .map(({ r }) => ({
      name: (r[COL.name] ?? '').trim(),
      arxivId: stripVersion(normalizeArxivId(r[COL.arxivId])),
      votes: Number(r[COL.votes]) || 0,
    }));
}

/** Escapes text for Slack mrkdwn. */
export function slackEscape(text) {
  return (text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/**
 * True when a run started by `cron` should post: of the two UTC schedules
 * (one per daylight-saving state), only the one landing on
 * CONFIG.slackReminder.hour in the club's time zone posts. Scheduled runs can start late; this uses the cron's
 * hour, not the start time, so a delay can't cause a skip or a double post.
 */
export function isReminderSchedule(cron, now = new Date()) {
  const { timezone } = CONFIG;
  const utcHour = Number(cron.trim().split(/\s+/)[1]);
  const at = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), utcHour));
  const localHour = Number(
    new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hour: 'numeric',
      hourCycle: 'h23',
    }).format(at)
  );
  return localHour === CONFIG.slackReminder.hour;
}

/**
 * Builds the reminder text (Slack mrkdwn).
 * @param {object} p
 * @param {{name, arxivId, votes}[]} p.papers  thisWeekPapers()
 * @param {(object[]|null)[]} p.trending        fetchTrending(); the first paper per category is shown
 * @param {{day, time}} p.meeting               e.g. { day: 'Friday', time: '3:30 PM CT' }
 * @param {string} p.submitUrl
 * @param {object} [p.titles]                   arXiv ID → paper title, if known
 */
export function buildReminder({ papers, trending, meeting, submitUrl, titles = {} }) {
  const lines = [];
  lines.push(
    `*📄 Journal Club — weekly paper reminder* (meeting ${meeting.day} at ${meeting.time}!)`,
    ''
  );

  const submitters = [...new Set(papers.map((p) => p.name).filter(Boolean))].map(
    (n) => `*${slackEscape(n)}*`
  );
  if (submitters.length === 0) {
    lines.push('No papers submitted yet this week — be the first! 🚀');
  } else if (submitters.length === 1) {
    lines.push(`Thank you ${submitters[0]} for submitting! 🎉`);
  } else {
    const last = submitters.pop();
    lines.push(`Thank you ${submitters.join(', ')}, and ${last} for submitting! 🎉`);
  }
  lines.push('');

  // Most votes wins; ties go to the earliest submission.
  const top = papers.reduce((best, p) => (!best || p.votes > best.votes ? p : best), null);
  if (top?.arxivId) {
    const title = titles[top.arxivId];
    const link =
      `<https://arxiv.org/abs/${top.arxivId}|${top.arxivId}>` +
      (title ? ` _${slackEscape(title)}_` : '');
    lines.push(
      top.votes > 0
        ? `🏆 *Top paper this week:* ${link} — ${top.votes} ${top.votes === 1 ? 'vote' : 'votes'}`
        : `📌 *This week's paper:* ${link} (no votes yet — go cast yours!)`
    );
    lines.push('');
  }

  lines.push(
    papers.length < 3
      ? "👀 Haven't submitted yet? There's still time — browse arXiv and share something interesting!"
      : "💡 Haven't submitted yet? You can still add a paper before the meeting.",
    `➡️  Submit here: ${submitUrl}`
  );

  const { arxivCategory, lookbackWeeks, categories } = CONFIG.trending;
  const tops = categories.map((_, i) => trending[i]?.[0] ?? null);
  if (tops.some(Boolean)) {
    lines.push(
      '',
      '─────────────────────────────────',
      `*📡 Trending in ${arxivCategory} — past ${lookbackWeeks} weeks* (full list on the site ↗)`,
      '_Ranked by citation count (via INSPIRE-HEP)_',
      ''
    );
    categories.forEach((cat, i) => {
      const t = tops[i];
      lines.push(`${cat.emoji} *${cat.label}*`);
      if (!t) {
        lines.push('  _No data available._');
      } else {
        const link = t.arxivId
          ? `<https://arxiv.org/abs/${t.arxivId}|${t.arxivId}>`
          : '_(no arXiv ID)_';
        lines.push(
          `  ${link} — *${t.citationsNoSelf}* citations excl. self / ${t.citations} total`
        );
        if (t.title) lines.push(`  _${slackEscape(t.title)}_`);
        if (t.authors) {
          lines.push(
            `  ${slackEscape(t.authors)}${t.affiliation ? ` · ${slackEscape(t.affiliation)}` : ''}`
          );
        }
      }
      lines.push('');
    });
  }
  return lines.join('\n').trimEnd();
}

// ── The post before the meeting ──────────────────────────────

/** How every post before the meeting starts, so the bot can tell it already posted. */
export const MEETING_POST_PREFIX = '📋 *Journal club in';

/**
 * This week's papers for the post before the meeting: each paper once (its
 * earliest submission), most votes first, ties to the earliest.
 * @returns {{name, arxivId, votes, why, url}[]}
 */
export function meetingPapers(rows, now = new Date()) {
  const week = weekStartDay(now);
  const seen = new Set();
  return rows
    .filter((r) => r[COL.timestamp] && isTrue(r[COL.approved]) && !isTrue(r[COL.removed]))
    .map((r) => ({ r, t: rowTime(r[COL.timestamp].trim()) }))
    .filter(({ t }) => !isNaN(t) && weekStartDay(t) === week)
    .sort((a, b) => a.t - b.t)
    .map(({ r }) => ({
      name: (r[COL.name] ?? '').trim(),
      arxivId: stripVersion(normalizeArxivId(r[COL.arxivId])),
      votes: Number(r[COL.votes]) || 0,
      why: ((r[COL.editedComment] || r[COL.comment]) ?? '').trim(),
      url: (r[COL.issueUrl] ?? '').trim(),
    }))
    .filter((p) => !p.arxivId || (!seen.has(p.arxivId) && seen.add(p.arxivId)))
    .sort((a, b) => b.votes - a.votes); // stable: ties keep the earliest first
}

/**
 * Today's moment to post: the meeting's start in the club's time zone, less
 * `minutesBefore`; null when today isn't the meeting day there.
 * @param {Date} now
 * @param {object} [config] - CONFIG.
 * @returns {Date|null}
 */
export function meetingPostTime(now = new Date(), config = CONFIG) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: config.timezone,
      weekday: 'long',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    })
      .formatToParts(now)
      .map((x) => [x.type, x.value])
  );
  if (p.weekday !== config.meeting.day) return null;
  const start = chicagoWallTime(
    `${p.month}/${p.day}/${p.year} ${config.meeting.start}:00`,
    config.timezone
  );
  return new Date(start.getTime() - config.meetingPost.minutesBefore * 60000);
}

/** A scheduled run waits at most this long, and posts at most this late. */
export const MEETING_POST_WAIT_MAX_MS = 60 * 60000;
export const MEETING_POST_LATE_MAX_MS = 20 * 60000;

/**
 * What a scheduled run does, given when it should post: { action: 'wait', ms }
 * (then post), 'post' now (it started a little late), or 'skip' (another
 * run's turn, or too late to be useful).
 */
export function meetingPostPlan(now, at) {
  if (!at) return { action: 'skip' };
  const ms = at - now;
  if (ms > MEETING_POST_WAIT_MAX_MS) return { action: 'skip' };
  if (ms > 0) return { action: 'wait', ms };
  return -ms <= MEETING_POST_LATE_MAX_MS ? { action: 'post' } : { action: 'skip' };
}

/**
 * The post before the meeting (Slack mrkdwn).
 * @param {object} p
 * @param {{name, arxivId, votes, why, url}[]} p.papers - meetingPapers()
 * @param {Record<string, string>} [p.titles] - arXiv ID → title, if known
 * @param {(name: string) => string} [p.shortName] - full name → name to show
 * @param {string} p.time - e.g. '3:30 PM CT'
 * @param {number} p.minutesBefore
 */
export function buildMeetingPost({
  papers,
  titles = {},
  shortName = (n) => n,
  time,
  minutesBefore,
}) {
  const head = `${MEETING_POST_PREFIX} ${minutesBefore} minutes* (${time})`;
  if (!papers.length) {
    return (
      `${head}: no papers on the table this week. See you there anyway!\n` +
      'Bring one for next time: post `Submit <arXiv ID> why` here.'
    );
  }
  const lines = [`${head}: this week's papers, most votes first.`, ''];
  papers.forEach((p, i) => {
    const title = slackEscape(titles[p.arxivId] || (p.arxivId ? `arXiv:${p.arxivId}` : 'A paper'));
    const link = p.arxivId ? `<https://arxiv.org/abs/${p.arxivId}|${title}>` : title;
    const votes = `👍 ${p.votes}`;
    const who = p.name ? ` · brought by ${slackEscape(shortName(p.name))}` : '';
    const issue = p.url ? ` · <${p.url}|vote>` : '';
    lines.push(`${i + 1}. *${link}*${who} · ${votes}${issue}`);
    const why = p.why.replace(/\s+/g, ' ');
    if (why) lines.push(`     _${slackEscape(why.length > 160 ? `${why.slice(0, 159)}…` : why)}_`);
  });
  return lines.join('\n');
}
