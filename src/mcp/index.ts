import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { loadConfig } from './config';
import { Civ7Service } from './service';
import { createCiv7McpServer } from './server';

async function main() {
  const config = loadConfig();
  const service = new Civ7Service(config);
  const server = createCiv7McpServer(service, config);
  const transport = new StdioServerTransport();

  const shutdown = async () => {
    try {
      await server.close();
      await service.close();
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  // IMPORTANT: Never write to stdout — stdout is reserved for MCP JSON-RPC frames.
  process.stderr.write(
    `[civ7-mcp] started (transport=${config.transport}, host=${config.host}, cdp=${config.cdpPort}, tuner=${config.tunerPort}, readOnly=${config.readOnly}, rawJs=${config.enableRawJs})\n`,
  );
  await server.connect(transport);
}

main().catch(err => {
  process.stderr.write(`[civ7-mcp] fatal: ${err instanceof Error ? err.stack || err.message : String(err)}\n`);
  process.exit(1);
});
