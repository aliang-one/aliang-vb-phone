// Task 14 (TDD red): the file-download slice state machine + its wiring into
// the one-and-only WS dispatch point (`handleTransportEvent`). The wiring test
// deliberately dispatches a normalized transport event through the REAL
// dispatcher — calling `handleFileDownloadEvent` directly would pass even if
// the `case 'file_download'` route was never added (progress bar forever dead).
jest.mock('../../services/platformTransport', () => ({
  platformTransport: {
    loadSnapshot: jest.fn(),
    disconnect: jest.fn(),
    connect: jest.fn(),
  },
}));

jest.mock('../../api/projects', () => ({
  ...jest.requireActual('../../api/projects'),
  startProjectFileDownload: jest.fn(),
  fetchProjectFileDownload: jest.fn(),
  cancelProjectFileDownload: jest.fn(),
}));

import {
  cancelProjectFileDownload,
  fetchProjectFileDownload,
  startProjectFileDownload,
  type FileDownloadStatus,
} from '../../api/projects';
import { ApiResponseError } from '../../api/client';
import { useControlCenterStore } from '../controlCenterStore';
import { phaseFromStatus } from '../slices/fileDownloadSlice';
import type { ControlCenterState } from '../types';
import type { PlatformFileDownloadStatus } from '../../services/platformTransport';

const mockedStart = startProjectFileDownload as jest.MockedFunction<
  typeof startProjectFileDownload
>;
const mockedFetch = fetchProjectFileDownload as jest.MockedFunction<
  typeof fetchProjectFileDownload
>;
const mockedCancel = cancelProjectFileDownload as jest.MockedFunction<
  typeof cancelProjectFileDownload
>;

const state = () => useControlCenterStore.getState();

const resetStore = () =>
  useControlCenterStore.setState({
    serverMode: true,
    fileDownloadActive: null,
    fileDownloadPhase: 'idle',
  } as Partial<ControlCenterState>);

const dispatch = (event: Parameters<ControlCenterState['handleTransportEvent']>[0]) =>
  useControlCenterStore.getState().handleTransportEvent(event);

const dispatchDownload = (download: PlatformFileDownloadStatus) =>
  dispatch({ type: 'file_download', download, raw: {} });

const seedActive = async (
  overrides?: Partial<{ requestId: string; status: FileDownloadStatus }>,
) => {
  mockedStart.mockResolvedValue(
    overrides?.status ?? {
      request_id: overrides?.requestId ?? 'rq-1',
      state: 'uploading',
      uploaded_bytes: 0,
      total_bytes: 2048,
    },
  );
  await state().startDownload('proj-1', 'src/main.ts', 'main.ts');
};

beforeEach(() => {
  jest.resetAllMocks();
  resetStore();
});

describe('phaseFromStatus (pure)', () => {
  it('maps server states onto client phases', () => {
    expect(phaseFromStatus('uploading')).toBe('uploading');
    expect(phaseFromStatus('ready')).toBe('ready');
    expect(phaseFromStatus('failed')).toBe('failed');
    expect(phaseFromStatus('completed')).toBe('idle');
    expect(phaseFromStatus('cancelled')).toBe('idle');
  });
});

describe('startDownload', () => {
  it('seeds a requesting active record, then flips to uploading with the 202 status', async () => {
    let resolveStart!: (status: FileDownloadStatus) => void;
    mockedStart.mockReturnValue(
      new Promise<FileDownloadStatus>(resolve => {
        resolveStart = resolve;
      }),
    );

    const pending = state().startDownload('proj-1', 'src/main.ts', 'main.ts');
    expect(mockedStart).toHaveBeenCalledWith('proj-1', 'src/main.ts');
    expect(state().fileDownloadPhase).toBe('requesting');
    expect(state().fileDownloadActive).toMatchObject({
      projectId: 'proj-1',
      path: 'src/main.ts',
      filename: 'main.ts',
      requestId: '',
    });

    resolveStart({
      request_id: 'rq-1',
      state: 'uploading',
      uploaded_bytes: 128,
      total_bytes: 2048,
    });
    await pending;

    expect(state().fileDownloadPhase).toBe('uploading');
    expect(state().fileDownloadActive).toMatchObject({
      requestId: 'rq-1',
      totalBytes: 2048,
      uploadedBytes: 128,
    });
  });

  it('re-pulls status once the 202 lands — pushes dropped while the POST was in flight are recovered', async () => {
    // The attribution guard drops every WS push that races the start POST
    // (requestId still ''). Once the 202 assigns the id, a single REST
    // reconcile must recover anything lost in that window.
    mockedStart.mockResolvedValue({
      request_id: 'rq-late',
      state: 'uploading',
      uploaded_bytes: 0,
      total_bytes: 4096,
    });
    mockedFetch.mockResolvedValue({
      request_id: 'rq-late',
      state: 'ready',
      uploaded_bytes: 4096,
      total_bytes: 4096,
      url: 'https://cos.example.com/late.ts',
    });

    await state().startDownload('proj-1', 'src/late.ts', 'late.ts');

    expect(mockedFetch).toHaveBeenCalledWith('proj-1', 'rq-late');
    expect(state().fileDownloadPhase).toBe('ready');
    expect(state().fileDownloadActive).toMatchObject({
      url: 'https://cos.example.com/late.ts',
      uploadedBytes: 4096,
    });
  });

  it('captures ApiError into markFailed so server error codes reach the sheet as reason', async () => {
    mockedStart.mockRejectedValue(
      new ApiResponseError(
        'Another download is already in progress',
        429,
        'download_in_progress',
      ),
    );

    await state().startDownload('proj-1', 'src/a.ts', 'a.ts');

    expect(state().fileDownloadPhase).toBe('failed');
    expect(state().fileDownloadActive).toMatchObject({
      projectId: 'proj-1',
      filename: 'a.ts',
      reason: 'Another download is already in progress',
    });
  });
});

describe('handleFileDownloadEvent', () => {
  it('ready stores the url and flips phase to ready', async () => {
    await seedActive();

    state().handleFileDownloadEvent({
      requestId: 'rq-1',
      state: 'ready',
      uploadedBytes: 2048,
      totalBytes: 2048,
      url: 'https://cos.example.com/main.ts?sign=x',
      expiresAt: '2026-09-21T00:00:00Z',
    });

    expect(state().fileDownloadPhase).toBe('ready');
    expect(state().fileDownloadActive).toMatchObject({
      url: 'https://cos.example.com/main.ts?sign=x',
      uploadedBytes: 2048,
      totalBytes: 2048,
    });
  });

  it('uploading events overwrite bytes idempotently — a repeat never resets progress to 0', async () => {
    await seedActive({
      status: { request_id: 'rq-1', state: 'uploading', uploaded_bytes: 512, total_bytes: 2048 },
    });

    state().handleFileDownloadEvent({ requestId: 'rq-1', state: 'uploading', uploadedBytes: 1024, totalBytes: 2048 });
    state().handleFileDownloadEvent({ requestId: 'rq-1', state: 'uploading', uploadedBytes: 1024, totalBytes: 2048 });

    expect(state().fileDownloadPhase).toBe('uploading');
    expect(state().fileDownloadActive).toMatchObject({ uploadedBytes: 1024, totalBytes: 2048 });
  });

  it('failed stores the reason and flips phase to failed', async () => {
    await seedActive();

    state().handleFileDownloadEvent({ requestId: 'rq-1', state: 'failed', reason: 'agent rpc timeout' });

    expect(state().fileDownloadPhase).toBe('failed');
    expect(state().fileDownloadActive?.reason).toBe('agent rpc timeout');
  });

  it('completed clears the active record back to idle', async () => {
    await seedActive();

    state().handleFileDownloadEvent({ requestId: 'rq-1', state: 'completed' });

    expect(state().fileDownloadActive).toBeNull();
    expect(state().fileDownloadPhase).toBe('idle');
  });

  it('cancelled clears the active record back to idle', async () => {
    await seedActive();

    state().handleFileDownloadEvent({ requestId: 'rq-1', state: 'cancelled' });

    expect(state().fileDownloadActive).toBeNull();
    expect(state().fileDownloadPhase).toBe('idle');
  });

  it('ignores events for a different requestId (stale push from an earlier download)', async () => {
    await seedActive();

    state().handleFileDownloadEvent({ requestId: 'rq-old', state: 'ready', url: 'https://cos/old' });

    expect(state().fileDownloadPhase).toBe('uploading');
    expect(state().fileDownloadActive?.url).toBeUndefined();
  });

  it('ignores events when no download is active', () => {
    state().handleFileDownloadEvent({ requestId: 'rq-ghost', state: 'ready', url: 'https://cos/ghost' });

    expect(state().fileDownloadActive).toBeNull();
    expect(state().fileDownloadPhase).toBe('idle');
  });

  it('does not regress saving/done phases on a late duplicate ready push (fields still merge)', async () => {
    await seedActive();
    state().handleFileDownloadEvent({ requestId: 'rq-1', state: 'ready', url: 'https://cos/main.ts' });
    state().markSaving();

    state().handleFileDownloadEvent({ requestId: 'rq-1', state: 'ready', url: 'https://cos/main.ts' });

    expect(state().fileDownloadPhase).toBe('saving');
    expect(state().fileDownloadActive?.url).toBe('https://cos/main.ts');
  });

  it('does not regress a ready phase on a late uploading push — ready is frozen too', async () => {
    await seedActive();
    state().handleFileDownloadEvent({
      requestId: 'rq-1',
      state: 'ready',
      uploadedBytes: 2048,
      totalBytes: 2048,
      url: 'https://cos/main.ts',
    });

    // A stale WS push (snapshot taken before the upload finished) reports the
    // old mid-upload phase and byte counter.
    state().handleFileDownloadEvent({ requestId: 'rq-1', state: 'uploading', uploadedBytes: 512, totalBytes: 2048 });

    expect(state().fileDownloadPhase).toBe('ready');
    expect(state().fileDownloadActive?.uploadedBytes).toBe(2048);
  });
});

describe('cancelDownload', () => {
  it('calls the DELETE api and lands on cancelled', async () => {
    await seedActive();
    mockedCancel.mockResolvedValue({ request_id: 'rq-1', state: 'cancelled' });

    await state().cancelDownload();

    expect(mockedCancel).toHaveBeenCalledWith('proj-1', 'rq-1');
    expect(state().fileDownloadActive).toBeNull();
    expect(state().fileDownloadPhase).toBe('cancelled');
  });
});

describe('refreshStatus (REST reconcile)', () => {
  it('reconciles a ready status via fetchProjectFileDownload', async () => {
    await seedActive();
    mockedFetch.mockResolvedValue({
      request_id: 'rq-1',
      state: 'ready',
      uploaded_bytes: 2048,
      total_bytes: 2048,
      url: 'https://cos.example.com/main.ts?sign=y',
    });

    await state().refreshStatus();

    expect(mockedFetch).toHaveBeenCalledWith('proj-1', 'rq-1');
    expect(state().fileDownloadPhase).toBe('ready');
    expect(state().fileDownloadActive?.url).toBe('https://cos.example.com/main.ts?sign=y');
  });

  // NET-06:候选只进 status GET。save 闸要等这次对账把「有/无候选」定下来。
  it('parses the lan candidate from the status GET and releases the save gate', async () => {
    await seedActive();
    const candidate = {
      type: 'lan_direct', addr: '192.168.1.10:45678', token: 'tok',
      transfer_id: 'rq-1', expires_at: '2026-12-19T00:00:30Z', fingerprint: 'ab'.repeat(32),
    };
    mockedFetch.mockResolvedValue({
      request_id: 'rq-1',
      state: 'ready',
      url: 'https://cos.example.com/main.ts?sign=y',
      direct_candidates: [candidate],
    });

    await state().refreshStatus();

    expect(state().fileDownloadActive?.lanCandidate).toEqual(candidate);
    expect(state().fileDownloadActive?.lanCandidateResolved).toBe(true);
  });

  it('releases the save gate even when the status GET carries no candidate', async () => {
    await seedActive();
    mockedFetch.mockResolvedValue({
      request_id: 'rq-1',
      state: 'ready',
      url: 'https://cos.example.com/main.ts?sign=y',
    });

    await state().refreshStatus();

    expect(state().fileDownloadActive?.lanCandidate).toBeUndefined();
    expect(state().fileDownloadActive?.lanCandidateResolved).toBe(true);
  });

  it('resets on 404 — the request died with a server restart', async () => {
    await seedActive();
    mockedFetch.mockRejectedValue(new ApiResponseError('download not found', 404));

    await state().refreshStatus();

    expect(state().fileDownloadActive).toBeNull();
    expect(state().fileDownloadPhase).toBe('idle');
  });

  it('leaves WS-driven state untouched on transient errors', async () => {
    await seedActive();
    mockedFetch.mockRejectedValue(new ApiResponseError('server exploded', 503));

    await state().refreshStatus();

    expect(state().fileDownloadPhase).toBe('uploading');
    expect(state().fileDownloadActive).not.toBeNull();
    // uploading 态的对账失败不放行 save 闸——等 ready 事件到了再对账一次。
    expect(state().fileDownloadActive?.lanCandidateResolved).toBeUndefined();
  });

  // NET-06:候选只进 status GET,而 getStatus 只在 ready 态协商。ready 事件
  // 到达后必须主动再对账一次,否则候选永远拿不到(全走 COS)。
  it('re-reconciles once when the ready event arrives without a settled candidate', async () => {
    // seedActive 走 startDownload:202 后紧跟一次对账(uploading,不协商)
    mockedFetch.mockResolvedValueOnce({ request_id: 'rq-1', state: 'uploading' });
    await seedActive();
    expect(state().fileDownloadPhase).toBe('uploading');
    expect(state().fileDownloadActive?.lanCandidateResolved).toBeUndefined();
    expect(mockedFetch).toHaveBeenCalledTimes(1);

    // ready 事件(WS 推送,不带候选)→ 应触发第二次对账,这次 getStatus 会协商
    const candidate = {
      type: 'lan_direct', addr: '192.168.1.10:45678', token: 'tok',
      transfer_id: 'rq-1', expires_at: '2026-12-20T00:00:30Z', fingerprint: 'ab'.repeat(32),
    };
    mockedFetch.mockResolvedValueOnce({
      request_id: 'rq-1', state: 'ready', url: 'https://cos.example.com/x',
      direct_candidates: [candidate],
    });
    state().handleFileDownloadEvent({
      requestId: 'rq-1', state: 'ready', url: 'https://cos.example.com/x',
    });
    await new Promise(r => setTimeout(r, 0));

    expect(mockedFetch).toHaveBeenCalledTimes(2);
    expect(state().fileDownloadPhase).toBe('ready');
    expect(state().fileDownloadActive?.lanCandidate).toEqual(candidate);
    expect(state().fileDownloadActive?.lanCandidateResolved).toBe(true);
  });

  it('does not re-reconcile once the candidate is already settled', async () => {
    mockedFetch.mockResolvedValueOnce({ request_id: 'rq-1', state: 'uploading' });
    await seedActive();
    const callsAfterFirst = mockedFetch.mock.calls.length;

    state().handleFileDownloadEvent({ requestId: 'rq-1', state: 'ready', url: 'u' });
    await new Promise(r => setTimeout(r, 0));
    const callsAfterReady = mockedFetch.mock.calls.length;
    expect(callsAfterReady).toBe(callsAfterFirst + 1);

    // 第二次 ready 推送(WS replay):候选已 settled,不再对账
    state().handleFileDownloadEvent({ requestId: 'rq-1', state: 'ready', url: 'u' });
    await new Promise(r => setTimeout(r, 0));
    expect(mockedFetch.mock.calls.length).toBe(callsAfterReady);
  });

  it('does not fetch when no download is active', async () => {
    await state().refreshStatus();

    expect(mockedFetch).not.toHaveBeenCalled();
  });

  it('does not regress ready on a stale REST snapshot either — the reconcile shares the frozen guard', async () => {
    await seedActive();
    state().handleFileDownloadEvent({
      requestId: 'rq-1',
      state: 'ready',
      uploadedBytes: 2048,
      totalBytes: 2048,
      url: 'https://cos/main.ts',
    });
    // REST GET answered from a lagging replica: still says uploading at 100B.
    mockedFetch.mockResolvedValue({
      request_id: 'rq-1',
      state: 'uploading',
      uploaded_bytes: 100,
      total_bytes: 2048,
    });

    await state().refreshStatus();

    expect(state().fileDownloadPhase).toBe('ready');
    expect(state().fileDownloadActive?.uploadedBytes).toBe(2048);
  });
});

describe('handleTransportEvent wiring (the dispatcher route)', () => {
  it('routes file_download transport events into the slice — the WS path must actually land', async () => {
    await seedActive({ requestId: 'rq-w' });

    dispatchDownload({ requestId: 'rq-w', state: 'ready', uploadedBytes: 100, totalBytes: 100, url: 'https://cos/w' });

    expect(state().fileDownloadPhase).toBe('ready');
    expect(state().fileDownloadActive).toMatchObject({ url: 'https://cos/w', uploadedBytes: 100 });

    dispatchDownload({ requestId: 'rq-w', state: 'completed' });

    expect(state().fileDownloadActive).toBeNull();
    expect(state().fileDownloadPhase).toBe('idle');
  });
});
