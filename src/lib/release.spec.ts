import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const releaseParserMock = vi.fn();

vi.mock('release-parser', () => ({
  default: releaseParserMock,
}));

let parseReleaseFolder: typeof import('./release.js').parseReleaseFolder;

beforeEach(async () => {
  releaseParserMock.mockReset();
  const module = await import('./release.js');
  parseReleaseFolder = module.parseReleaseFolder;
});

afterEach(() => {
  vi.resetModules();
});

describe('parseReleaseFolder', () => {
  it('returns ok for a valid release folder name', () => {
    releaseParserMock.mockReturnValue({ data: { season: 5, episode: 1 } });

    const result = parseReleaseFolder('Fargo.S05E01.1080p.WEB.h264-NTb');

    expect(result.status).toBe('ok');
    expect(result.status === 'ok' ? result.release : null).toEqual({
      data: { season: 5, episode: 1 },
    });
  });

  it('returns error when parser output is missing season or episode', () => {
    releaseParserMock.mockReturnValue({ data: { season: 5, episode: null } });

    const result = parseReleaseFolder('Fargo.S05.1080p.WEB.h264-NTb');

    expect(result.status).toBe('error');
    expect(result.status === 'error' ? result.error.message : null).toBe(
      'Release must contain season and episode'
    );
  });

  it('returns error when release-parser throws', () => {
    releaseParserMock.mockImplementation(() => {
      throw new Error('parser failure');
    });

    const result = parseReleaseFolder('invalid-release');

    expect(result.status).toBe('error');
    expect(result.status === 'error' ? result.error.message : null).toBe('parser failure');
  });
});
