import fs from 'node:fs/promises';
import path from 'node:path';
import { getDatabase } from './db.js';
import type { PrismaClient } from '@prisma/client';
import { parseReleaseFolder } from './release.js';
import type pino from 'pino';

export interface ScanResult {
  ingested: number;
  skipped: number;
  failed: number;
}

interface ReleaseRecord {
  filePath: string;
  name: string;
  parsedData: string;
}

async function readDirectory(directoryPath: string): Promise<string[]> {
  const entries = await fs.readdir(directoryPath, { withFileTypes: true });
  return entries.filter(entry => entry.isDirectory()).map(entry => entry.name);
}

async function persistRelease(record: ReleaseRecord, database: PrismaClient): Promise<boolean> {
  const existing = await database.release.findUnique({
    where: { filePath: record.filePath },
  });

  if (existing) {
    return false;
  }

  await database.release.create({
    data: record,
  });

  return true;
}

function isSeasonPackRelease(release: unknown): boolean {
  if (typeof release !== 'object' || release === null) {
    return false;
  }

  const data = (release as { data?: Record<string, unknown> }).data;
  if (typeof data !== 'object' || data === null) {
    return false;
  }

  const episode = data.episode;
  const season = data.season;

  if (typeof season !== 'number') {
    return false;
  }

  if (typeof episode === 'string' && episode.includes('-')) {
    return true;
  }

  if (episode === null) {
    return true;
  }

  return false;
}

export async function scanLibrary(rootPath: string, logger: pino.Logger): Promise<ScanResult> {
  const database = getDatabase();
  const localLogger = logger.child({ module: 'scan', context: scanLibrary.name });

  const result: ScanResult = { ingested: 0, skipped: 0, failed: 0 };

  async function walk(currentPath: string): Promise<void> {
    const folderName = path.basename(currentPath);
    const parsed = parseReleaseFolder(folderName);

    if (parsed.status === 'ok' && isSeasonPackRelease(parsed.release)) {
      let children: string[];
      try {
        children = await readDirectory(currentPath);
      } catch (error) {
        result.failed += 1;
        localLogger.error(
          { path: currentPath, error: error instanceof Error ? error.message : String(error) },
          'Failed to read season-pack container'
        );
        return;
      }

      await Promise.all(children.map(child => walk(path.join(currentPath, child))));
      return;
    }

    if (parsed.status === 'ok') {
      const record: ReleaseRecord = {
        filePath: currentPath,
        name: folderName,
        parsedData: JSON.stringify(parsed.release),
      };

      const created = await persistRelease(record, database);
      if (created) {
        result.ingested += 1;
      } else {
        result.skipped += 1;
      }

      return;
    }

    let children: string[];
    try {
      children = await readDirectory(currentPath);
    } catch (error) {
      result.failed += 1;
      localLogger.error(
        { path: currentPath, error: error instanceof Error ? error.message : String(error) },
        'Failed to read directory'
      );
      return;
    }

    await Promise.all(children.map(child => walk(path.join(currentPath, child))));
  }

  let rootChildren: string[];
  try {
    rootChildren = await readDirectory(rootPath);
  } catch (error) {
    result.failed += 1;
    localLogger.error(
      { path: rootPath, error: error instanceof Error ? error.message : String(error) },
      'Failed to read library root'
    );
    return result;
  }

  await Promise.all(rootChildren.map(child => walk(path.join(rootPath, child))));
  return result;
}
