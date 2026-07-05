import ReleaseParser from 'release-parser';

export interface ReleaseParseSuccess {
  status: 'ok';
  release: unknown;
}

export interface ReleaseParseError {
  status: 'error';
  error: Error;
}

export type ReleaseParseResult = ReleaseParseSuccess | ReleaseParseError;

export function parseReleaseFolder(folderName: string): ReleaseParseResult {
  try {
    const release = ReleaseParser(folderName);

    const data = (release as { data?: Record<string, unknown> }).data;
    if (typeof data !== 'object' || data === null) {
      return { status: 'error', error: new Error('Invalid parser output') };
    }

    const season = data.season;
    const episode = data.episode;

    if (season === null || season === undefined || episode === null || episode === undefined) {
      return { status: 'error', error: new Error('Release must contain season and episode') };
    }

    return { status: 'ok', release };
  } catch (error) {
    if (error instanceof Error) {
      return { status: 'error', error };
    }

    return { status: 'error', error: new Error('Unknown release-parser failure') };
  }
}
