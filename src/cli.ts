#!/usr/bin/env node

import { Command } from 'commander';
import { config, LOGGER } from './registry.js';
import { scanLibrary } from './lib/scan.js';

const program = new Command();

program.name('torrance').description('Torrance CLI').version('0.0.1');

program
  .command('ingest')
  .description('Scan the configured library root and persist discovered release folders')
  .action(async () => {
    const logger = LOGGER.child({ name: 'cli' });
    logger.info({ libraryRoot: config.LIBRARY_ROOT }, 'Starting ingest scan');

    try {
      const result = await scanLibrary(config.LIBRARY_ROOT, logger);
      logger.info(
        {
          ingested: result.ingested,
          skipped: result.skipped,
          failed: result.failed,
        },
        'Ingest scan completed'
      );
      process.exit(0);
    } catch (error) {
      logger.error(
        { error: error instanceof Error ? error.message : String(error) },
        'Ingest scan failed'
      );
      process.exit(1);
    }
  });

program.parseAsync(process.argv).catch(error => {
  LOGGER.error({ error: error instanceof Error ? error.message : String(error) }, 'CLI failure');
  process.exit(1);
});
