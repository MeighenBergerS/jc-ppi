/**
 * slack-votes.test.js — Tests for 👍 votes from Slack (scripts/papers/slack-votes.js).
 * Run with: node --test tests/slack-votes.test.js
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { LABELS, importedMarker } from '../scripts/papers/lib.js';
import { slackMarker } from '../scripts/papers/slack-submit.js';
import {
  ANNOUNCE_PREFIX,
  ANNOUNCED_MARKER,
  slackMessageOf,
  shouldAnnounce,
  announcementText,
  announcedComment,
  announcedIssue,
  thumbsUp,
  slackVoteCounts,
  fetchSlackVotes,
} from '../scripts/papers/slack-votes.js';

const REPO = 'o/r';
const BOT = 'UBOT';
const url = (n) => `https://github.com/${REPO}/issues/${n}`;

const issue = (over = {}) => ({
  number: 7,
  state: 'open',
  created_at: '2026-12-07T15:00:00Z',
  html_url: url(7),
  labels: [{ name: LABELS.paper }],
  body: '### arXiv ID or link\n\n2611.12345\n',
  ...over,
});

describe('slackMessageOf', () => {
  it('reads the marker of a paper brought in Slack', () => {
    const body = `${slackMarker('C0123', '1700000000.000100')}\n### arXiv ID or link\n\n1`;
    assert.deepEqual(slackMessageOf(body), { channel: 'C0123', ts: '1700000000.000100' });
    assert.equal(slackMessageOf('### arXiv ID or link\n\n1'), null);
    assert.equal(slackMessageOf(undefined), null);
  });
});

describe('shouldAnnounce', () => {
  it('announces a new, approved, open paper with a title', () => {
    assert.equal(shouldAnnounce(issue(), [], true), true);
  });

  it('not without a title, or once announced', () => {
    assert.equal(shouldAnnounce(issue(), [], false), false);
    assert.equal(shouldAnnounce(issue(), [{ body: announcedComment() }], true), false);
    assert.ok(announcedComment().startsWith(ANNOUNCED_MARKER));
  });

  it('not before approval, nor closed, old, Slack, imported or Trending papers', () => {
    const paper = { name: LABELS.paper };
    const cases = {
      'needs approval': issue({ labels: [paper, { name: LABELS.needsApproval }] }),
      closed: issue({ state: 'closed' }),
      'before announcements started': issue({ created_at: '2026-12-04T15:00:00Z' }),
      'from Slack': issue({ body: `${slackMarker('C1', '1.2')}\n` }),
      imported: issue({ body: importedMarker({ timestamp: '1/1/2026 1:00:00', votes: 1 }) }),
      'imported label': issue({ labels: [paper, { name: LABELS.imported }] }),
      trending: issue({ labels: [paper, { name: LABELS.trending }] }),
    };
    for (const [why, i] of Object.entries(cases)) {
      assert.equal(shouldAnnounce(i, [], true), false, why);
    }
  });
});

describe('announcementText', () => {
  const text = announcementText({
    url: url(7),
    title: 'Sterile <neutrinos> & you',
    arxivId: '2611.12345',
    name: 'Jane',
    why: '  Neat\n\nresult <@U1>  ',
  });

  it('links the issue, escaped, and asks for a 👍', () => {
    assert.ok(
      text.startsWith(`${ANNOUNCE_PREFIX} <${url(7)}|Sterile &lt;neutrinos&gt; &amp; you>`)
    );
    assert.match(text, /arXiv:2611\.12345/);
    assert.match(text, /Suggested by Jane/);
    assert.match(text, /^> Neat result &lt;@U1&gt;$/m);
    assert.match(text, /👍 this message/);
  });

  it('shortens a long reason and leaves out an empty one', () => {
    const long = announcementText({
      url: url(1),
      title: 't',
      arxivId: '1',
      name: 'J',
      why: 'x'.repeat(500),
    });
    assert.match(long, /^> x{299}…$/m);
    const none = announcementText({ url: url(1), title: 't', arxivId: '1', name: 'J' });
    assert.doesNotMatch(none, /^>/m);
  });

  it('is found again as the announcement of its issue', () => {
    assert.equal(announcedIssue({ user: BOT, text }, BOT, REPO), 7);
    assert.equal(announcedIssue({ user: 'U1', text }, BOT, REPO), null, 'not by the bot');
    assert.equal(announcedIssue({ user: BOT, text: `hi ${url(7)}` }, BOT, REPO), null);
    assert.equal(announcedIssue({ user: BOT, text }, BOT, 'o/other'), null, 'other repository');
  });
});

describe('thumbsUp', () => {
  it('counts people who reacted 👍 in any skin tone once, without the bot', () => {
    const message = {
      reactions: [
        { name: '+1', users: ['U1', 'U2', BOT], count: 3 },
        { name: '+1::skin-tone-4', users: ['U2', 'U3'], count: 2 },
        { name: 'thumbsup', users: ['U4'], count: 1 },
        { name: 'heart', users: ['U5'], count: 1 },
        { name: '-1', users: ['U6'], count: 1 },
      ],
    };
    assert.equal(thumbsUp(message, BOT), 4);
    assert.equal(thumbsUp({}, BOT), 0);
  });

  it('adds people Slack leaves out of a busy reaction', () => {
    assert.equal(thumbsUp({ reactions: [{ name: '+1', users: ['U1'], count: 3 }] }, BOT), 3);
  });
});

describe('slackVoteCounts', () => {
  const up = (...users) => [{ name: '+1', users, count: users.length }];
  const slackIssue = issue({ number: 8, body: `${slackMarker('C1', '100.1')}\n` });
  const otherChannel = issue({ number: 9, body: `${slackMarker('C2', '100.1')}\n` });
  const announced = issue({ number: 7 });
  const messages = [
    { ts: '100.1', user: 'U1', text: 'Submit 2611.12345', reactions: up('U1', 'U2') },
    {
      ts: '200.1',
      user: BOT,
      text: announcementText({ url: url(7), title: 't', arxivId: '1', name: 'J' }),
      reactions: up('U3'),
    },
    {
      ts: '300.1',
      user: BOT,
      text: announcementText({ url: url(99), title: 't', arxivId: '1', name: 'J' }),
      reactions: up('U3'),
    },
  ];

  it("counts each paper's own message", () => {
    const votes = slackVoteCounts(messages, [slackIssue, otherChannel, announced], {
      channel: 'C1',
      botUser: BOT,
      repo: REPO,
    });
    assert.deepEqual([...votes].sort(), [
      [7, 1],
      [8, 2],
    ]);
  });
});

describe('fetchSlackVotes', () => {
  it('reads every page of the channel', async () => {
    const calls = [];
    const slack = async (method, params = {}) => {
      calls.push([method, params.cursor]);
      if (method === 'auth.test') return { user_id: BOT };
      return params.cursor
        ? {
            messages: [
              {
                ts: '2.1',
                user: BOT,
                text: announcementText({ url: url(7), title: 't', arxivId: '1', name: 'J' }),
                reactions: [{ name: '+1', users: ['U1'], count: 1 }],
              },
            ],
          }
        : { messages: [], response_metadata: { next_cursor: 'next' } };
    };
    const votes = await fetchSlackVotes(slack, 'C1', [issue()], REPO);
    assert.equal(votes.get(7), 1);
    assert.equal(calls.length, 3);
  });

  it('gives no Slack votes when Slack fails', async () => {
    const slack = async () => {
      throw new Error('Slack auth.test: invalid_auth');
    };
    const original = console.error;
    console.error = () => {};
    try {
      assert.equal((await fetchSlackVotes(slack, 'C1', [issue()], REPO)).size, 0);
    } finally {
      console.error = original;
    }
  });
});
