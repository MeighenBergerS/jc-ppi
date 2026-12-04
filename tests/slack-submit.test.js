/**
 * slack-submit.test.js — Tests for papers brought in Slack (scripts/papers/slack-submit.js).
 * Run with: node --test tests/slack-submit.test.js
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { FIELDS, parseIssueForm } from '../scripts/papers/lib.js';
import {
  slackText,
  parseSubmission,
  slackIssueBody,
  slackMarker,
  addedReply,
  alreadyHandled,
  slackName,
} from '../scripts/papers/slack-submit.js';

describe('slackText', () => {
  it('turns Slack links into their address', () => {
    assert.equal(
      slackText(
        'see <https://arxiv.org/abs/2611.12345|arxiv.org/abs/2611.12345> and <https://x.org>'
      ),
      'see https://arxiv.org/abs/2611.12345 and https://x.org'
    );
  });

  it('keeps mention labels, drops bare mentions, and undoes escapes', () => {
    assert.equal(
      slackText('<@U123> and <#C9|journal-club> &lt;3 &amp; more'),
      ' and journal-club <3 & more'
    );
  });
});

describe('parseSubmission', () => {
  it('ignores messages that do not start with Submit', () => {
    for (const text of ['', 'hello', 'I will submit 2611.12345 later', 'submitted 2611.12345']) {
      assert.equal(parseSubmission(text), null, text);
    }
  });

  it('reads the ID and the reason, in any trigger style', () => {
    const cases = [
      ['Submit 2611.12345 neat result', { arxiv: '2611.12345', why: 'neat result' }],
      ['submit: 2611.12345v2 — neat result', { arxiv: '2611.12345', why: 'neat result' }],
      ['SUBMIT - neat result 2611.12345', { arxiv: '2611.12345', why: 'neat result' }],
      [
        'Submit <https://arxiv.org/abs/2611.12345v3|arxiv.org/abs/2611.12345v3> because sterile neutrinos',
        { arxiv: '2611.12345', why: 'because sterile neutrinos' },
      ],
      ['Submit https://arxiv.org/pdf/2611.12345.pdf', { arxiv: '2611.12345', why: '' }],
      ['Submit hep-ph/9901123 a classic', { arxiv: 'hep-ph/9901123', why: 'a classic' }],
      ['Submit 708.1137 old one', { arxiv: '0708.1137', why: 'old one' }],
    ];
    for (const [text, want] of cases) assert.deepEqual(parseSubmission(text), want, text);
  });

  it('keeps line breaks in the reason', () => {
    assert.deepEqual(parseSubmission('Submit 2611.12345\nline one\nline two'), {
      arxiv: '2611.12345',
      why: 'line one\nline two',
    });
  });

  it('flags a Submit without an arXiv ID', () => {
    assert.deepEqual(parseSubmission('Submit the new IceCube paper'), {
      arxiv: null,
      why: 'the new IceCube paper',
    });
  });
});

describe('slackIssueBody', () => {
  const body = slackIssueBody({
    arxiv: '2611.12345',
    why: 'Neat <b>result</b> for @everyone\n### Fake field',
    name: 'Jane Doe',
    channel: 'C0123',
    ts: '1700000000.000100',
  });

  it('is in the form layout the bot reads', () => {
    const fields = parseIssueForm(body);
    assert.equal(fields[FIELDS.arxiv], '2611.12345');
    assert.equal(fields[FIELDS.name], 'Jane Doe');
    assert.deepEqual(Object.keys(fields), [FIELDS.arxiv, FIELDS.why, FIELDS.name]);
  });

  it('carries the message marker', () => {
    assert.ok(body.startsWith(slackMarker('C0123', '1700000000.000100')));
  });

  it('makes Slack text safe: no HTML, no @mentions, no fake fields', () => {
    assert.doesNotMatch(body, /<b>/);
    assert.doesNotMatch(body, / @everyone/);
    assert.match(body, /\\### Fake field/);
  });

  it('says _No response_ without a reason', () => {
    const empty = slackIssueBody({
      arxiv: '2611.12345',
      why: '',
      name: 'J',
      channel: 'C1',
      ts: '1',
    });
    assert.equal(parseIssueForm(empty)[FIELDS.why], '');
  });
});

describe('replies and state', () => {
  it('the reply links the issue', () => {
    assert.match(addedReply('2611.12345', 'https://github.com/o/r/issues/9'), /issues\/9/);
  });

  it('a message is handled once the bot reacted ✅ or ❓', () => {
    assert.equal(alreadyHandled({}, 'UBOT'), false);
    assert.equal(
      alreadyHandled({ reactions: [{ name: 'white_check_mark', users: ['U1'] }] }, 'UBOT'),
      false
    );
    assert.equal(
      alreadyHandled({ reactions: [{ name: 'white_check_mark', users: ['UBOT'] }] }, 'UBOT'),
      true
    );
    assert.equal(
      alreadyHandled({ reactions: [{ name: 'question', users: ['UBOT'] }] }, 'UBOT'),
      true
    );
  });

  it('shows the real name, then the display name', () => {
    assert.equal(slackName({ profile: { real_name: 'Jane Doe', display_name: 'jd' } }), 'Jane Doe');
    assert.equal(slackName({ profile: { display_name: 'jd' } }), 'jd');
    assert.equal(slackName({}), 'Slack member');
  });
});
