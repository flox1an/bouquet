import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import axios from 'axios';
import type { BlobDescriptor } from 'blossom-client-sdk';
import * as blossom from './blossom';
import { ingestOnComplete, transferBlob, type TransferPhase } from './transfer';
import type { Server } from './useUserServers';

const mocks = vi.hoisted(() => ({ ingestUpload: vi.fn() }));
vi.mock('./blossom', async importOriginal => ({ ...(await importOriginal<typeof blossom>()) }));
vi.mock('../catalog/catalogClient', () => ({
  getCatalogClient: () => ({ ingestUpload: (...args: unknown[]) => mocks.ingestUpload(...args) }),
}));

const sign = async () => ({ id: '', pubkey: '', created_at: 0, kind: 0, tags: [], content: '', sig: '' }) as never;

const target: Server = { type: 'blossom', name: 'target', url: 'https://target.example' };
const descriptor = (sha256: string): BlobDescriptor => ({
  sha256,
  url: `https://target.example/${sha256}`,
  type: 'image/jpeg',
  size: 1,
  uploaded: 1,
});

const httpError = (status: number, message = `HTTP ${status}`) =>
  Object.assign(new Error(message), { response: { status } });

beforeEach(() => {
  vi.spyOn(axios, 'head').mockRejectedValue(new Error('offline'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  mocks.ingestUpload.mockReset();
});

describe('transferBlob mirror fallback', () => {
  it('falls back to download-and-upload when the server does not support mirroring, and says so', async () => {
    const httpError405 = Object.assign(new Error('HTTP 405'), { response: { status: 405 } });
    vi.spyOn(blossom, 'mirrordBlossomBlob').mockRejectedValue(httpError405);
    vi.spyOn(blossom, 'downloadBlossomBlob').mockResolvedValue({
      data: new Blob(['x']),
      type: 'image/jpeg',
    } as never);
    vi.spyOn(blossom, 'uploadBlossomBlob').mockResolvedValue(descriptor('a'.repeat(64)));
    const onMirrorUnsupported = vi.fn();

    const result = await transferBlob('https://source.example/' + 'a'.repeat(64), target, sign, {
      allowMirror: true,
      onMirrorUnsupported,
    });

    expect(onMirrorUnsupported).toHaveBeenCalledOnce();
    expect(result.url).toContain('target.example');
    expect(vi.mocked(blossom.uploadBlossomBlob)).toHaveBeenCalled();
  });

  it.each([409, 502])('falls back to download-and-upload when mirror fails with %i (BUD-04)', async status => {
    vi.spyOn(blossom, 'mirrordBlossomBlob').mockRejectedValue(
      Object.assign(new Error(`HTTP ${status}`), { response: { status } })
    );
    vi.spyOn(blossom, 'downloadBlossomBlob').mockResolvedValue({
      data: new Blob(['x']),
      type: 'image/jpeg',
    } as never);
    vi.spyOn(blossom, 'uploadBlossomBlob').mockResolvedValue(descriptor('a'.repeat(64)));
    const onMirrorUnsupported = vi.fn();

    const result = await transferBlob('https://source.example/' + 'a'.repeat(64), target, sign, {
      allowMirror: true,
      onMirrorUnsupported,
    });

    expect(onMirrorUnsupported).toHaveBeenCalledOnce();
    expect(result.url).toContain('target.example');
    expect(vi.mocked(blossom.uploadBlossomBlob)).toHaveBeenCalled();
  });

  it('still falls back but does not report unsupported for an ordinary server error', async () => {
    vi.spyOn(blossom, 'mirrordBlossomBlob').mockRejectedValue(httpError(500));
    vi.spyOn(blossom, 'downloadBlossomBlob').mockResolvedValue({
      data: new Blob(['x']),
      type: 'image/jpeg',
    } as never);
    vi.spyOn(blossom, 'uploadBlossomBlob').mockResolvedValue(descriptor('a'.repeat(64)));
    const onMirrorUnsupported = vi.fn();

    await transferBlob('https://source.example/blob', target, sign, { onMirrorUnsupported });

    expect(onMirrorUnsupported).not.toHaveBeenCalled();
    expect(vi.mocked(blossom.uploadBlossomBlob)).toHaveBeenCalled();
  });

  it('propagates cancellation from a mirror attempt without falling back', async () => {
    vi.spyOn(blossom, 'mirrordBlossomBlob').mockRejectedValue(new Error('Operation cancelled'));
    const download = vi.spyOn(blossom, 'downloadBlossomBlob');

    await expect(transferBlob('https://source.example/blob', target, sign)).rejects.toThrow('Operation cancelled');
    expect(download).not.toHaveBeenCalled();
  });
});

describe('transferBlob mirror and download flows', () => {
  it('mirrors successfully, forwarding the source hash and reporting progress and completion', async () => {
    const mirrored = descriptor('c'.repeat(64));
    const mirror = vi.spyOn(blossom, 'mirrordBlossomBlob').mockResolvedValue(mirrored);
    const phases: TransferPhase[] = [];
    const onProgress = vi.fn();
    const onCompleted = vi.fn();
    const controller = new AbortController();

    const result = await transferBlob('https://source.example/original', target, sign, {
      signal: controller.signal,
      sourceSha256: 'c'.repeat(64),
      onPhaseChange: phase => phases.push(phase),
      onProgress,
      onCompleted,
    });

    expect(result).toEqual(mirrored);
    expect(phases).toEqual(['validating', 'mirroring', 'completed']);
    expect(onProgress).toHaveBeenCalledWith({ loaded: 1, bytes: 1, lengthComputable: true });
    expect(onCompleted).toHaveBeenCalledWith(mirrored, 'mirror');
    expect(mirror).toHaveBeenCalledWith(
      'https://target.example',
      'https://source.example/original',
      expect.any(Function),
      controller.signal,
      'c'.repeat(64)
    );
  });

  it('downloads and uploads when mirroring is disabled', async () => {
    const mirror = vi.spyOn(blossom, 'mirrordBlossomBlob');
    vi.spyOn(blossom, 'downloadBlossomBlob').mockResolvedValue({
      data: new Blob(['payload'], { type: 'image/png' }),
      type: 'image/png',
    } as never);
    const uploaded = descriptor('d'.repeat(64));
    const upload = vi.spyOn(blossom, 'uploadBlossomBlob').mockResolvedValue(uploaded);
    const phases: TransferPhase[] = [];
    const onCompleted = vi.fn();

    const result = await transferBlob('https://source.example/path/picture.png', target, sign, {
      allowMirror: false,
      onPhaseChange: phase => phases.push(phase),
      onCompleted,
    });

    expect(result).toEqual(uploaded);
    expect(mirror).not.toHaveBeenCalled();
    expect(phases).toEqual(['validating', 'downloading', 'uploading', 'completed']);
    expect(onCompleted).toHaveBeenCalledWith(uploaded, 'upload');
    const uploadedFile = upload.mock.calls[0][1] as File;
    expect(uploadedFile).toBeInstanceOf(File);
    expect(uploadedFile.name).toBe('picture.png');
    expect(uploadedFile.type).toBe('image/png');
  });

  it('uploads a blob: URL directly without downloading or mirroring', async () => {
    const mirror = vi.spyOn(blossom, 'mirrordBlossomBlob');
    const download = vi.spyOn(blossom, 'downloadBlossomBlob');
    const uploaded = descriptor('e'.repeat(64));
    const upload = vi.spyOn(blossom, 'uploadBlossomBlob').mockResolvedValue(uploaded);
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ blob: async () => new Blob(['cover'], { type: 'image/jpeg' }) })
    );
    const phases: TransferPhase[] = [];
    const onCompleted = vi.fn();

    const result = await transferBlob('blob:cover', target, sign, {
      onPhaseChange: phase => phases.push(phase),
      onCompleted,
    });

    expect(result).toEqual(uploaded);
    expect(mirror).not.toHaveBeenCalled();
    expect(download).not.toHaveBeenCalled();
    expect(phases).toEqual(['validating', 'uploading', 'completed']);
    expect(upload).toHaveBeenCalledWith(target.url, expect.any(File), sign, undefined, undefined);
    const uploadedFile = upload.mock.calls[0][1] as File;
    expect(uploadedFile.name).toBe('cover.jpg');
    expect(uploadedFile.type).toBe('image/jpeg');
    expect(onCompleted).toHaveBeenCalledWith(uploaded, 'upload');
  });

  it('reports a blob: URL upload phase even when the HEAD probe fails', async () => {
    vi.mocked(axios.head).mockRejectedValue(httpError(500));
    vi.spyOn(blossom, 'uploadBlossomBlob').mockResolvedValue(descriptor('f'.repeat(64)));
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ blob: async () => new Blob(['cover'], { type: 'image/jpeg' }) })
    );
    const onPhaseChange = vi.fn();

    await transferBlob('blob:cover', target, sign, { onPhaseChange });

    expect(onPhaseChange).toHaveBeenCalledWith('uploading');
  });
});

describe('transferBlob validation, retries and cancellation', () => {
  it('rejects immediately when the signal is already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const head = vi.mocked(axios.head);

    await expect(transferBlob('https://source.example/a', target, sign, { signal: controller.signal })).rejects.toThrow(
      'Transfer cancelled'
    );
    expect(head).not.toHaveBeenCalled();
  });

  it.each([404, 410])('reports a missing source blob for HTTP %i', async status => {
    vi.mocked(axios.head).mockRejectedValue(httpError(status));

    await expect(transferBlob('https://source.example/missing', target, sign)).rejects.toMatchObject({
      name: 'SourceBlobNotFoundError',
      message: 'Source file is missing (not found on origin server).',
    });
  });

  it('does not retry a non-retryable failure', async () => {
    vi.spyOn(blossom, 'downloadBlossomBlob').mockRejectedValue(new Error('forbidden by policy'));
    const download = vi.spyOn(blossom, 'downloadBlossomBlob');
    vi.spyOn(blossom, 'uploadBlossomBlob');

    await expect(transferBlob('https://source.example/a', target, sign, { maxRetries: 3 })).rejects.toThrow(
      'forbidden by policy'
    );
    expect(download).toHaveBeenCalledOnce();
  });

  it('retries a transient upload failure after backoff and then succeeds', async () => {
    vi.useFakeTimers();
    vi.spyOn(blossom, 'mirrordBlossomBlob');
    vi.spyOn(blossom, 'downloadBlossomBlob').mockResolvedValue({
      data: new Blob(['x'], { type: 'image/jpeg' }),
      type: 'image/jpeg',
    } as never);
    const uploaded = descriptor('b'.repeat(64));
    const upload = vi
      .spyOn(blossom, 'uploadBlossomBlob')
      .mockRejectedValueOnce(Object.assign(new Error('Network Error'), { code: 'ECONNRESET' }))
      .mockResolvedValueOnce(uploaded);
    const onCompleted = vi.fn();

    const transfer = transferBlob('https://source.example/a', target, sign, {
      maxRetries: 1,
      onCompleted,
    });
    await vi.advanceTimersByTimeAsync(1000);

    await expect(transfer).resolves.toEqual(uploaded);
    expect(upload).toHaveBeenCalledTimes(2);
    expect(onCompleted).toHaveBeenCalledWith(uploaded, 'upload');
  });

  it('times out an upload that never settles', async () => {
    vi.useFakeTimers();
    vi.spyOn(blossom, 'downloadBlossomBlob').mockResolvedValue({
      data: new Blob(['x'], { type: 'image/jpeg' }),
      type: 'image/jpeg',
    } as never);
    const pending = Promise.withResolvers<BlobDescriptor>();
    vi.spyOn(blossom, 'uploadBlossomBlob').mockReturnValue(pending.promise);

    const transfer = transferBlob('https://source.example/a', target, sign, { timeout: 500 });
    const expectation = expect(transfer).rejects.toThrow('Operation timed out');
    await vi.advanceTimersByTimeAsync(500);
    await expectation;
  });
});

describe('ingestOnComplete', () => {
  it('does nothing without a pubkey', () => {
    const completed = ingestOnComplete(undefined, target);
    expect(completed(descriptor('a'.repeat(64)), 'upload')).toBeUndefined();
    expect(mocks.ingestUpload).not.toHaveBeenCalled();
  });

  it('ingests uploads and mirrors with the method flag and swallows ingestion failures', async () => {
    const completed = ingestOnComplete('pk', target);
    const blob = descriptor('a'.repeat(64));
    mocks.ingestUpload.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('catalog offline'));

    await expect(completed(blob, 'upload')).resolves.toBeUndefined();
    await expect(completed(blob, 'mirror')).resolves.toBeUndefined();

    expect(mocks.ingestUpload).toHaveBeenNthCalledWith(1, 'pk', { url: target.url, type: target.type }, blob, false);
    expect(mocks.ingestUpload).toHaveBeenNthCalledWith(2, 'pk', { url: target.url, type: target.type }, blob, true);
  });
});
