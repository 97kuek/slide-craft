import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import { WorkspaceError } from './local-store.mjs';

// Hands comments from the board to an AI session (Claude Code, Codex) that is waiting on the same deck file.
// The session runs `storyboard.py watch <file>`, which long-polls wait(); the board's send button calls send().
// A comment sent while nobody waits is kept (in memory) for the next session that starts waiting.

const longest = 55_000;
const listening = 75_000; // a watcher reconnects every ~50 s, so it counts as listening between polls

function key(path) {
  if (typeof path !== 'string' || !path.trim() || path.includes('\0')) throw new WorkspaceError(400, 'ファイルのパスがありません。');
  const full = resolve(path);
  try { return realpathSync(full); } catch { return full; }
}

function cleanAgent(value) {
  const agent = String(value ?? '').replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 40);
  return agent || 'AI';
}

export function createNoteInbox() {
  const boxes = new Map();
  const box = path => {
    const id = key(path);
    if (!boxes.has(id)) boxes.set(id, { pending: null, waiters: new Set(), seen: new Map() });
    return boxes.get(id);
  };

  function listeners(path) {
    const entry = box(path);
    const now = Date.now();
    const agents = new Set([...entry.waiters].map(waiter => waiter.agent));
    for (const [agent, at] of entry.seen) if (now - at < listening) agents.add(agent);
    return [...agents];
  }

  function send(path, prompt) {
    if (typeof prompt !== 'string' || !prompt.trim()) throw new WorkspaceError(400, '送るコメントがありません。');
    if (prompt.length > 200_000) throw new WorkspaceError(413, 'コメントが長すぎます。');
    const entry = box(path);
    const [waiter] = entry.waiters;
    if (waiter) {
      entry.waiters.delete(waiter);
      waiter.deliver(prompt);
      return { delivered: true, agent: waiter.agent };
    }
    entry.pending = prompt;
    return { delivered: false, agents: listeners(path) };
  }

  function wait(path, agentName, timeout, closed) {
    const entry = box(path);
    const agent = cleanAgent(agentName);
    entry.seen.set(agent, Date.now());
    if (entry.pending) {
      const prompt = entry.pending;
      entry.pending = null;
      return Promise.resolve({ prompt });
    }
    const limit = Math.max(1000, Math.min(Number(timeout) || longest, longest));
    return new Promise(done => {
      const waiter = {
        agent,
        deliver(prompt) { clearTimeout(timer); done({ prompt }); },
      };
      const timer = setTimeout(() => {
        entry.waiters.delete(waiter);
        entry.seen.set(agent, Date.now());
        done({ prompt: null });
      }, limit);
      entry.waiters.add(waiter);
      closed(() => {
        if (!entry.waiters.delete(waiter)) return;
        clearTimeout(timer);
        done(null);
      });
    });
  }

  return { send, wait, listeners };
}
