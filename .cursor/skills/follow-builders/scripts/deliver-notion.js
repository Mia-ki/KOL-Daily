#!/usr/bin/env node

import { readFile } from 'fs/promises';
import { existsSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';
import { config as loadEnv } from 'dotenv';

const USER_DIR = join(homedir(), '.follow-builders');
const ENV_PATH = join(USER_DIR, '.env');

function getArgValue(flag) {
  const args = process.argv.slice(2);
  const idx = args.indexOf(flag);
  if (idx !== -1 && args[idx + 1]) return args[idx + 1];
  return null;
}

async function getDigestText() {
  const msg = getArgValue('--message');
  if (msg) return msg;

  const filePath = getArgValue('--file');
  if (filePath) return readFile(filePath, 'utf-8');

  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf-8');
}

async function getMeta() {
  const metaFile = getArgValue('--meta-file');
  if (!metaFile) return null;
  return JSON.parse(await readFile(metaFile, 'utf-8'));
}

function splitChunks(text, max = 1800) {
  const lines = text.split('\n');
  const chunks = [];
  let current = '';

  for (const line of lines) {
    const next = current ? `${current}\n${line}` : line;
    if (next.length > max && current) {
      chunks.push(current);
      current = line;
    } else {
      current = next;
    }
  }

  if (current.trim()) chunks.push(current);
  return chunks;
}

function blocksFromText(text) {
  const chunks = splitChunks(text);
  return chunks.map(chunk => ({
    object: 'block',
    type: 'paragraph',
    paragraph: {
      rich_text: [{ type: 'text', text: { content: chunk } }]
    }
  }));
}

function markdownToBlocks(markdown) {
  const lines = markdown.split('\n');
  const blocks = [];

  for (const lineRaw of lines) {
    const line = lineRaw.trimEnd();
    if (!line.trim()) continue;

    if (line.startsWith('### ')) {
      blocks.push({
        object: 'block',
        type: 'heading_3',
        heading_3: { rich_text: [{ type: 'text', text: { content: line.slice(4).trim() } }] }
      });
      continue;
    }
    if (line.startsWith('## ')) {
      blocks.push({
        object: 'block',
        type: 'heading_2',
        heading_2: { rich_text: [{ type: 'text', text: { content: line.slice(3).trim() } }] }
      });
      continue;
    }
    if (line.startsWith('# ')) {
      blocks.push({
        object: 'block',
        type: 'heading_1',
        heading_1: { rich_text: [{ type: 'text', text: { content: line.slice(2).trim() } }] }
      });
      continue;
    }
    if (line.startsWith('- ')) {
      blocks.push({
        object: 'block',
        type: 'bulleted_list_item',
        bulleted_list_item: {
          rich_text: [{ type: 'text', text: { content: line.slice(2).trim() } }]
        }
      });
      continue;
    }
    if (/^https?:\/\//.test(line.trim())) {
      blocks.push({
        object: 'block',
        type: 'bookmark',
        bookmark: { url: line.trim() }
      });
      continue;
    }

    blocks.push({
      object: 'block',
      type: 'paragraph',
      paragraph: { rich_text: [{ type: 'text', text: { content: line } }] }
    });
  }

  return blocks.length > 0 ? blocks : blocksFromText(markdown);
}

function digestTitle() {
  const dateText = new Date().toLocaleDateString('en-CA', {
    timeZone: 'Asia/Hong_Kong'
  });
  return `AI Builders Digest - ${dateText}`;
}

function notionHeaders(notionApiKey) {
  return {
    'Authorization': `Bearer ${notionApiKey}`,
    'Notion-Version': '2022-06-28',
    'Content-Type': 'application/json'
  };
}

async function notionFetch(url, notionApiKey, method = 'GET', body) {
  const res = await fetch(url, {
    method,
    headers: notionHeaders(notionApiKey),
    body: body ? JSON.stringify(body) : undefined
  });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Notion API error: ${res.status} ${err}`);
  }
  return res.json();
}

async function createDigestDatabase({ notionApiKey, parentPageId }) {
  return notionFetch('https://api.notion.com/v1/databases', notionApiKey, 'POST', {
    parent: { type: 'page_id', page_id: parentPageId },
    title: [{ type: 'text', text: { content: 'AI KOL Digests' } }],
    properties: {
      Name: { title: {} },
      Date: { date: {} },
      'Top Builders': { rich_text: {} },
      'Quick Summary': { rich_text: {} }
    }
  });
}

function textProp(value) {
  return { rich_text: [{ type: 'text', text: { content: value || '' } }] };
}

function buildDatabaseProperties(meta, digestText, dbProperties = null) {
  const builders = Array.isArray(meta?.x) ? meta.x : [];
  const topBuilders = builders
    .sort((a, b) => (b.tweets?.length || 0) - (a.tweets?.length || 0))
    .slice(0, 5)
    .map(b => b.name)
    .join(', ');
  const quickLine = (digestText.split('\n').find(line => line.trim().startsWith('- ')) || '').replace(/^- /, '');

  if (!dbProperties) {
    return {
      Name: { title: [{ type: 'text', text: { content: digestTitle() } }] },
      Date: { date: { start: new Date().toISOString() } },
      'Top Builders': textProp(topBuilders),
      'Quick Summary': textProp(quickLine)
    };
  }

  const entries = Object.entries(dbProperties);
  const titleKey = entries.find(([, v]) => v.type === 'title')?.[0];
  const dateKey = entries.find(([k, v]) => v.type === 'date' && /date/i.test(k))?.[0]
    || entries.find(([, v]) => v.type === 'date')?.[0];
  const quickKey = entries.find(([k, v]) => v.type === 'rich_text' && /quick|summary/i.test(k))?.[0];
  const topKey = entries.find(([k, v]) => v.type === 'rich_text' && /top|builder/i.test(k))?.[0];

  const props = {};
  if (titleKey) props[titleKey] = { title: [{ type: 'text', text: { content: digestTitle() } }] };
  if (dateKey) props[dateKey] = { date: { start: new Date().toISOString() } };
  if (quickKey) props[quickKey] = textProp(quickLine);
  if (topKey) props[topKey] = textProp(topBuilders);
  return props;
}

async function createNotionChildPage({ notionApiKey, parentPageId, digestText }) {
  return notionFetch('https://api.notion.com/v1/pages', notionApiKey, 'POST', {
    parent: { page_id: parentPageId },
    properties: {
      title: {
        title: [{ type: 'text', text: { content: digestTitle() } }]
      }
    },
    children: blocksFromText(digestText)
  });
}

async function createNotionDatabaseRow({ notionApiKey, databaseId, digestText, meta }) {
  const db = await notionFetch(`https://api.notion.com/v1/databases/${databaseId}`, notionApiKey);
  const mappedProps = buildDatabaseProperties(meta, digestText, db.properties || {});
  if (Object.keys(mappedProps).length === 0) {
    throw new Error('Could not map database properties. Add at least one title/date/rich_text column.');
  }
  return notionFetch('https://api.notion.com/v1/pages', notionApiKey, 'POST', {
    parent: { database_id: databaseId },
    properties: mappedProps,
    children: markdownToBlocks(digestText)
  });
}

async function main() {
  if (existsSync(ENV_PATH)) loadEnv({ path: ENV_PATH });
  const meta = await getMeta();
  const initDb = process.argv.includes('--init-db');

  const notionApiKey = process.env.NOTION_API_KEY;
  const parentPageId = process.env.NOTION_PARENT_PAGE_ID;
  const databaseId = process.env.NOTION_DATABASE_ID;

  if (!notionApiKey) {
    throw new Error('NOTION_API_KEY not found in ~/.follow-builders/.env');
  }
  if (!databaseId && !parentPageId) {
    throw new Error('Set NOTION_DATABASE_ID or NOTION_PARENT_PAGE_ID in ~/.follow-builders/.env');
  }

  if (initDb) {
    if (!parentPageId) throw new Error('NOTION_PARENT_PAGE_ID is required for --init-db');
    const db = await createDigestDatabase({ notionApiKey, parentPageId });
    console.log(JSON.stringify({
      status: 'ok',
      method: 'notion',
      mode: 'database_initialized',
      databaseId: db.id,
      url: db.url
    }));
    return;
  }

  const digestText = (await getDigestText()).trim();
  if (!digestText) {
    console.log(JSON.stringify({ status: 'skipped', reason: 'Empty digest text' }));
    return;
  }

  const created = databaseId
    ? await createNotionDatabaseRow({ notionApiKey, databaseId, digestText, meta })
    : await createNotionChildPage({ notionApiKey, parentPageId, digestText });

  console.log(JSON.stringify({
    status: 'ok',
    method: 'notion',
    mode: databaseId ? 'database_row' : 'child_page',
    pageId: created.id,
    url: created.url
  }));
}

main().catch(err => {
  console.log(JSON.stringify({ status: 'error', method: 'notion', message: err.message }));
  process.exit(1);
});
