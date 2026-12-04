/* ============================================================
   scripts/papers/slack-api.js — A minimal Slack Web API client
   ============================================================
   Shared by the Slack bots (slack-submissions.js,
   meeting-post.js). Calls are form-encoded, which every method
   accepts (some read methods ignore JSON bodies).
   ============================================================ */

/**
 * A client for the bot token: call(method, params) resolves to Slack's
 * reply, and throws when Slack answers ok: false.
 * @param {string} token - The bot token (xoxb-…).
 * @returns {(method: string, params?: object) => Promise<object>}
 */
export function slackClient(token) {
  return async function call(method, params = {}) {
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
  };
}
