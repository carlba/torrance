import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs/promises';
import path from 'node:path';
import type pino from 'pino';
import type { PrismaClient } from '@prisma/client';

process.env.DATABASE_URL = 'postgresql://torrance:torrance@localhost:5433/torrance';
process.env.LIBRARY_ROOT = '/tmp';

const releaseRecords: { filePath: string; name: string; parsedData: string }[] = [];

const fakeDatabase = {
  release: {
    findUnique: vi.fn(
      ({ where }: { where: { filePath: string } }) =>
        releaseRecords.find(record => record.filePath === where.filePath) ?? null
    ),
    create: vi.fn(({ data }: { data: { filePath: string; name: string; parsedData: string } }) => {
      releaseRecords.push(data);
      return data;
    }),
    findMany: vi.fn(() =>
      [...releaseRecords].sort((first, second) => first.filePath.localeCompare(second.filePath))
    ),
    deleteMany: vi.fn(() => {
      releaseRecords.length = 0;
    }),
  },
  $transaction: vi.fn(async (callback: (tx: typeof fakeDatabase) => Promise<unknown>) =>
    callback(fakeDatabase)
  ),
};

vi.mock('./db.js', () => ({
  getDatabase: vi.fn(() => fakeDatabase),
}));

const { getDatabase } = await import('./db.js');
const { scanLibrary } = await import('./scan.js');

const scanLogger = { child: vi.fn().mockReturnThis(), error: vi.fn() } as unknown as pino.Logger;
const mockedGetDatabase = vi.mocked(getDatabase);

const tempDir = path.join(process.cwd(), 'tmp', 'scan-spec');

async function createDirectory(dirPath: string): Promise<void> {
  await fs.mkdir(dirPath, { recursive: true });
}

beforeEach(async () => {
  releaseRecords.length = 0;
  mockedGetDatabase.mockClear();
  await fs.rm(tempDir, { recursive: true, force: true });
  await createDirectory(tempDir);
});

afterEach(async () => {
  await fs.rm(tempDir, { recursive: true, force: true });
  releaseRecords.length = 0;
});

describe('scanLibrary', () => {
  it('ingests a parsed release folder and does not recurse inside it', async () => {
    const seriesDir = path.join(tempDir, 'Fargo.S05E01.1080p.WEB.h264-NTb');
    await createDirectory(seriesDir);
    await createDirectory(path.join(seriesDir, 'Sample'));

    const result = await scanLibrary(tempDir, scanLogger);

    expect(result.ingested).toBe(1);
    expect(result.skipped).toBe(0);
    expect(result.failed).toBe(0);
  });

  it('recurses into non-release folders and ingests nested releases', async () => {
    const seasonDir = path.join(tempDir, 'Fargo');
    const episodeDir = path.join(seasonDir, 'Fargo.S05E01.1080p.WEB.h264-NTb');

    await createDirectory(episodeDir);

    const result = await scanLibrary(tempDir, scanLogger);

    expect(result.ingested).toBe(1);
    expect(result.skipped).toBe(0);
    expect(result.failed).toBe(0);
  });

  it('skips already ingested release folders on re-run', async () => {
    const releaseDir = path.join(tempDir, 'Fargo.S05E01.1080p.WEB.h264-NTb');
    await createDirectory(releaseDir);

    const firstResult = await scanLibrary(tempDir, scanLogger);
    const secondResult = await scanLibrary(tempDir, scanLogger);

    expect(firstResult.ingested).toBe(1);
    expect(secondResult.ingested).toBe(0);
    expect(secondResult.skipped).toBe(1);
  });

  it('descends into season-pack containers and ingests nested releases', async () => {
    const seasonPackDir = path.join(tempDir, 'Fargo.S05.1080p.WEB.h264-NTb');
    const episodeOneDir = path.join(seasonPackDir, 'Fargo.S05E01.1080p.WEB.h264-NTb');
    const episodeTwoDir = path.join(seasonPackDir, 'Fargo.S05E02.1080p.WEB.h264-NTb');

    await createDirectory(episodeOneDir);
    await createDirectory(episodeTwoDir);

    const result = await scanLibrary(tempDir, scanLogger);

    expect(result.ingested).toBe(2);
    expect(result.skipped).toBe(0);
    expect(result.failed).toBe(0);
  });

  it('ingests a season-pack container with real episode release folders', async () => {
    const seasonPackDir = path.join(tempDir, 'Severance.S01.1080p.BluRay.x264-BORDURE');
    const episodeOneDir = path.join(seasonPackDir, 'Severance.S01E01.1080p.BluRay.x264-BORDURE');
    const episodeTwoDir = path.join(seasonPackDir, 'Severance.S01E02.1080p.BluRay.x264-BORDURE');
    const episodeOneSampleDir = path.join(episodeOneDir, 'Sample');
    const episodeOneProofDir = path.join(episodeOneDir, 'Proof');
    const episodeOneRar = path.join(
      episodeOneDir,
      'severance.s01e01.1080p.bluray.x264-bordure.rar'
    );

    await createDirectory(episodeOneSampleDir);
    await createDirectory(episodeOneProofDir);
    await fs.writeFile(episodeOneRar, 'dummy');
    await createDirectory(episodeTwoDir);

    const result = await scanLibrary(tempDir, scanLogger);

    expect(result.ingested).toBe(2);
    expect(result.skipped).toBe(0);
    expect(result.failed).toBe(0);
  });

  it('ingests a complex season structure with nested release folders', async () => {
    const rootSeries = path.join(tempDir, 'Kidding');
    const seasonOne = path.join(rootSeries, 'S01');
    const seasonTwo = path.join(rootSeries, 'S02');

    const ep101 = path.join(seasonOne, 'Kidding.S01E01.1080p.WEB.H264-METCON');
    const ep101Sample = path.join(ep101, 'Sample');
    const ep101Proof = path.join(ep101, 'Proof');
    const ep101Rar = path.join(ep101, 'kidding.s01e01.1080p.web.h264-metcon.rar');

    const ep102 = path.join(seasonOne, 'Kidding.S01E02.1080p.WEB.h264-CONVOY');
    const ep102Sample = path.join(ep102, 'Sample');
    const ep102Rar = path.join(ep102, 'kidding.s01e02.1080p.web.h264-convoy.rar');

    const ep103 = path.join(seasonOne, 'Kidding.S01E03.1080p.WEB.h264-CONVOY');
    const ep103Plex = path.join(ep103, 'Plex Versions', 'Custom_ iOS 3191', 'Kidding');
    const ep103Sample = path.join(ep103, 'Sample');
    const ep103Rar = path.join(ep103, 'kidding.s01e03.1080p.web.h264-convoy.rar');

    const ep109 = path.join(seasonOne, 'Kidding.S01E09.MULTi.1080p.HDTV.x264-HYBRiS');
    const ep109Sample = path.join(ep109, 'Sample');

    const ep201 = path.join(seasonTwo, 'Kidding.S02E01.iNTERNAL.1080p.WEB.H264-AMRAP');
    const ep205 = path.join(seasonTwo, 'Kidding.S02E05.1080p.WEB.H264-XLF');
    const ep205Rar = path.join(ep205, 'kidding.s02e05.1080p.web.h264-xlf.rar');

    const seasonPack02 = path.join(seasonTwo, 'Kidding.S02.iNTERNAL.1080p.WEB.H264-SCENE');
    const seasonPack0201 = path.join(seasonPack02, 'Kidding.S02E01.iNTERNAL.1080p.WEB.H264-AMRAP');
    const seasonPack0202 = path.join(seasonPack02, 'Kidding.S02E02.iNTERNAL.1080p.WEB.H264-AMRAP');
    const seasonPack0203 = path.join(seasonPack02, 'Kidding.S02E03.iNTERNAL.1080p.WEB.H264-AMRAP');

    await createDirectory(ep101Sample);
    await createDirectory(ep101Proof);
    await fs.writeFile(ep101Rar, 'dummy');

    await createDirectory(ep102Sample);
    await fs.writeFile(ep102Rar, 'dummy');

    await createDirectory(ep103Plex);
    await createDirectory(ep103Sample);
    await fs.writeFile(ep103Rar, 'dummy');

    await createDirectory(ep109Sample);
    await createDirectory(ep201);
    await createDirectory(ep205);
    await fs.writeFile(ep205Rar, 'dummy');

    await createDirectory(seasonPack0201);
    await createDirectory(seasonPack0202);
    await createDirectory(seasonPack0203);

    const prisma = getDatabase();
    let result: Awaited<ReturnType<typeof scanLibrary>> | undefined;

    await expect(
      prisma.$transaction(async tx => {
        mockedGetDatabase.mockReturnValue(tx as unknown as PrismaClient);
        result = await scanLibrary(tempDir, scanLogger);

        expect(result).toEqual({ ingested: 9, skipped: 0, failed: 0 });

        const releases = await tx.release.findMany({ orderBy: { filePath: 'asc' } });
        expect(releases).toHaveLength(9);
        expect(releases.map(release => release.name).sort()).toEqual(
          [
            'Kidding.S01E01.1080p.WEB.H264-METCON',
            'Kidding.S01E02.1080p.WEB.h264-CONVOY',
            'Kidding.S01E03.1080p.WEB.h264-CONVOY',
            'Kidding.S01E09.MULTi.1080p.HDTV.x264-HYBRiS',
            'Kidding.S02E01.iNTERNAL.1080p.WEB.H264-AMRAP',
            'Kidding.S02E05.1080p.WEB.H264-XLF',
            'Kidding.S02E01.iNTERNAL.1080p.WEB.H264-AMRAP',
            'Kidding.S02E02.iNTERNAL.1080p.WEB.H264-AMRAP',
            'Kidding.S02E03.iNTERNAL.1080p.WEB.H264-AMRAP',
          ].sort()
        );
        expect(releases.every(release => release.filePath.startsWith(tempDir))).toBe(true);

        throw new Error('ROLLBACK_TEST_TRANSACTION');
      })
    ).rejects.toThrow('ROLLBACK_TEST_TRANSACTION');

    expect(result).toEqual({ ingested: 9, skipped: 0, failed: 0 });
  });

  it('skips sample files and non-release folders', async () => {
    const sampleFile = path.join(tempDir, 'sample.txt');
    const nonReleaseDir = path.join(tempDir, 'not-a-release');

    await fs.writeFile(sampleFile, 'This is a sample file.');
    await createDirectory(nonReleaseDir);

    const result = await scanLibrary(tempDir, scanLogger);

    expect(result.ingested).toBe(0);
    expect(result.skipped).toBe(0);
    expect(result.failed).toBe(0);
  });

  it('logs and skips unreadable directories without aborting', async () => {
    await fs.chmod(tempDir, 0o000);

    const result = await scanLibrary(tempDir, scanLogger);

    await fs.chmod(tempDir, 0o700);

    expect(result.failed).toBeGreaterThanOrEqual(1);
  });
});
