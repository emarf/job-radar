import path from 'node:path';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { connectPool } from '../db.ts';
import { loadProfile } from '../match/profile.ts';
import { buildMcpServer } from './mcp.ts';

// Started by Claude Code (see examples/mcp.json). stdout carries the MCP protocol, so nothing else may
// print there; messages go to stderr. profile.yaml is read from the repo root, wherever the client starts us.
const root = path.resolve(import.meta.dirname, '../..');
const profile = loadProfile(path.join(root, 'profile.yaml'));
const db = connectPool();
const server = buildMcpServer(db, profile);
await server.connect(new StdioServerTransport());
console.error(`radar MCP server ready (profile ${profile.version})`);

const shutdown = async () => {
  await server.close();
  await db.end();
  process.exit(0);
};
process.stdin.on('close', shutdown);
process.on('SIGTERM', shutdown);
