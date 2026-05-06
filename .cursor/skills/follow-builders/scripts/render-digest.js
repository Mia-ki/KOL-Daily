#!/usr/bin/env node

import { readFile } from 'fs/promises';

async function readInput() {
  const args = process.argv.slice(2);
  const fileIdx = args.indexOf('--file');
  if (fileIdx !== -1 && args[fileIdx + 1]) {
    return readFile(args[fileIdx + 1], 'utf-8');
  }

  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf-8');
}

function oneLine(text, maxLen = 220) {
  if (!text) return '';
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLen) return normalized;
  return `${normalized.slice(0, maxLen - 1)}...`;
}

function localDateParts() {
  const now = new Date();
  return {
    display: now.toLocaleString('en-US', {
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      timeZone: 'Asia/Hong_Kong'
    }),
    stamp: now.toLocaleDateString('en-CA', { timeZone: 'Asia/Hong_Kong' })
  };
}

function buildDigest(payload) {
  const stats = payload.stats || {};
  const builders = Array.isArray(payload.x) ? payload.x : [];
  const podcasts = Array.isArray(payload.podcasts) ? payload.podcasts : [];
  const blogs = Array.isArray(payload.blogs) ? payload.blogs : [];
  const { display } = localDateParts();

  const topBuilders = [...builders]
    .sort((a, b) => (b.tweets?.length || 0) - (a.tweets?.length || 0))
    .slice(0, 5);

  const quickLines = [
    `- ${stats.xBuilders || 0} builders, ${stats.totalTweets || 0} tweets tracked today.`,
    `- ${stats.podcastEpisodes || 0} podcast episode(s), ${stats.blogPosts || 0} blog post(s) in feed.`,
    topBuilders.length > 0
      ? `- Most active builders: ${topBuilders.map(b => b.name).join(', ')}.`
      : '- Most active builders: none today.'
  ];

  const lines = [];
  lines.push(`# AI Builders Digest`);
  lines.push(`Date (HKT): ${display}`);
  lines.push('');
  lines.push('## Quick Summary');
  lines.push(...quickLines);
  lines.push('');
  lines.push('## Detailed Notes');
  lines.push('');

  if (builders.length === 0 && podcasts.length === 0 && blogs.length === 0) {
    lines.push('No new updates today.');
    return lines.join('\n');
  }

  if (builders.length > 0) {
    lines.push('### Builder Signals');
    const selected = [...builders]
      .sort((a, b) => (b.tweets?.length || 0) - (a.tweets?.length || 0))
      .slice(0, 12);

    for (const builder of selected) {
      lines.push(`- ${builder.name} (${oneLine(builder.bio, 90) || 'AI builder'})`);
      const tweets = Array.isArray(builder.tweets) ? builder.tweets.slice(0, 2) : [];
      if (tweets.length === 0) {
        lines.push('  - No notable posts');
        continue;
      }
      for (const tweet of tweets) {
        lines.push(`  - ${oneLine(tweet.text)}`);
        if (tweet.url) lines.push(`    ${tweet.url}`);
      }
    }
    lines.push('');
  }

  if (podcasts.length > 0) {
    lines.push('### Podcast Highlights');
    for (const p of podcasts.slice(0, 2)) {
      lines.push(`- ${p.name}: ${oneLine(p.title, 140)}`);
      if (p.url) lines.push(`  ${p.url}`);
      if (p.transcript) lines.push(`  ${oneLine(p.transcript, 260)}`);
    }
    lines.push('');
  }

  if (blogs.length > 0) {
    lines.push('### Blog Highlights');
    for (const b of blogs.slice(0, 3)) {
      lines.push(`- ${oneLine(b.title || b.source || 'Blog update', 140)}`);
      if (b.url) lines.push(`  ${b.url}`);
      if (b.summary) lines.push(`  ${oneLine(b.summary, 260)}`);
    }
  }

  return lines.join('\n').trim();
}

async function main() {
  const raw = await readInput();
  const parsed = JSON.parse(raw);
  const digest = buildDigest(parsed);
  process.stdout.write(digest);
}

main().catch(err => {
  console.error(JSON.stringify({ status: 'error', message: err.message }));
  process.exit(1);
});
