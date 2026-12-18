import {
  parseLanCandidate, lanDirectDialAvailable, shouldAttemptLanDirect, dialAndFetch,
} from '../lanDirectDownload';
import { getTlsPinnedClient } from 'aliang-tls-pinned';
import type { TlsPinnedClient } from 'aliang-tls-pinned';

// LAN 直连下载(NET-06):候选解析、能力闸、拨号腿 dialAndFetch 的协议拼装
// 与失败语义。原生 Nitro 模块整体 mock——单测只验 JS 侧:hello 行格式、
// 元数据行拆分、钉扎不符/连接失败时抛(调用方回落 COS)。

jest.mock('aliang-tls-pinned', () => ({
  getTlsPinnedClient: jest.fn(),
}));

const mockedGetClient = getTlsPinnedClient as jest.MockedFunction<typeof getTlsPinnedClient>;

const goodCandidate = {
  type: 'lan_direct',
  addr: '192.168.1.10:45678',
  token: 'tok',
  transfer_id: 'dl_t7_abc123',
  expires_at: '2026-11-17T00:00:30.000Z',
  fingerprint: 'ab'.repeat(32),
};

function makeClient(overrides: Partial<TlsPinnedClient> = {}): TlsPinnedClient {
  return {
    connect: jest.fn().mockReturnValue('conn-1'),
    send: jest.fn(),
    readAll: jest.fn(),
    close: jest.fn(),
    ...overrides,
  } as unknown as TlsPinnedClient;
}

function toBase64(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64');
}

beforeEach(() => {
  mockedGetClient.mockReset();
});

describe('parseLanCandidate', () => {
  it('合法候选原样通过(指纹归一小写)', () => {
    const parsed = parseLanCandidate({ direct_candidates: [goodCandidate] });
    expect(parsed).not.toBeNull();
    expect(parsed!.addr).toBe('192.168.1.10:45678');
    expect(parsed!.transfer_id).toBe('dl_t7_abc123');
    expect(parsed!.fingerprint).toBe('ab'.repeat(32));
  });

  it('缺 direct_candidates / 空数组 / 非 lan_direct 条目 → null(纯 COS)', () => {
    expect(parseLanCandidate(undefined)).toBeNull();
    expect(parseLanCandidate({})).toBeNull();
    expect(parseLanCandidate({ direct_candidates: [] })).toBeNull();
    expect(parseLanCandidate({ direct_candidates: [{ type: 'relay_cos' }] })).toBeNull();
  });

  it('畸形候选逐项拒收(主机名/无端口/指纹长度/缺 transfer_id/长 token)', () => {
    const variants = [
      { ...goodCandidate, addr: 'peer.local:45678' },
      { ...goodCandidate, addr: '192.168.1.10' },
      { ...goodCandidate, addr: '192.168.1.10:' },
      { ...goodCandidate, fingerprint: 'abcd' },
      { ...goodCandidate, transfer_id: '' },
      { ...goodCandidate, token: 'x'.repeat(129) },
    ];
    for (const bad of variants) {
      expect(parseLanCandidate({ direct_candidates: [bad] })).toBeNull();
    }
  });

  it('首条畸形跳过后继续看下一条(与 Go 侧 parse 同语义)', () => {
    const parsed = parseLanCandidate({
      direct_candidates: [{ type: 'lan_direct', addr: 'bad', token: 't', transfer_id: 'x', fingerprint: 'zz' }, goodCandidate],
    });
    expect(parsed?.addr).toBe('192.168.1.10:45678');
  });
});

describe('能力闸与放行判定', () => {
  it('原生模块缺席(Jest 默认):lanDirectDialAvailable=false,shouldAttempt 恒 false → COS', () => {
    mockedGetClient.mockReturnValue(null);
    expect(lanDirectDialAvailable()).toBe(false);
    expect(shouldAttemptLanDirect({ state: 'ready', direct_candidates: [goodCandidate] })).toBe(false);
    expect(shouldAttemptLanDirect(undefined)).toBe(false);
    expect(shouldAttemptLanDirect({ state: 'uploading', direct_candidates: [goodCandidate] })).toBe(false);
  });

  it('原生模块就绪 + ready + 合法候选 → 放行直连', () => {
    mockedGetClient.mockReturnValue(makeClient());
    expect(lanDirectDialAvailable()).toBe(true);
    expect(shouldAttemptLanDirect({ state: 'ready', direct_candidates: [goodCandidate] })).toBe(true);
    // 非 ready 态仍不放行
    expect(shouldAttemptLanDirect({ state: 'uploading', direct_candidates: [goodCandidate] })).toBe(false);
  });
});

describe('dialAndFetch', () => {
  it('正常路径:connect(钉扎)→ hello 行 → readAll → 拆元数据行 → close', async () => {
    const client = makeClient();
    const meta = JSON.stringify({ size: 5 });
    const fileBytes = 'hello';
    (client.readAll as jest.Mock).mockReturnValue(toBase64(`${meta}\n${fileBytes}`));
    mockedGetClient.mockReturnValue(client);

    const result = await dialAndFetch(parseLanCandidate({ direct_candidates: [goodCandidate] })!, 1024);

    expect(client.connect).toHaveBeenCalledWith('192.168.1.10', 45678, 'ab'.repeat(32));
    const sentArg = (client.send as jest.Mock).mock.calls[0][1];
    expect(Buffer.from(sentArg, 'base64').toString('utf8')).toBe(
      JSON.stringify({ token: 'tok', transfer_id: 'dl_t7_abc123' }) + '\n',
    );
    expect(client.readAll).toHaveBeenCalledWith('conn-1', 1024);
    expect(result.declaredSize).toBe(5);
    expect(Buffer.from(result.base64, 'base64').toString('utf8')).toBe('hello');
    expect(client.close).toHaveBeenCalledWith('conn-1');
  });

  it('钉扎不符(connect 抛 fingerprint_mismatch)→ 原样抛,调用方回落 COS', async () => {
    const client = makeClient({
      connect: jest.fn().mockImplementation(() => {
        throw new Error('fingerprint_mismatch');
      }),
    });
    mockedGetClient.mockReturnValue(client);

    await expect(
      dialAndFetch(parseLanCandidate({ direct_candidates: [goodCandidate] })!, 1024),
    ).rejects.toThrow('fingerprint_mismatch');
    // 连接都没建起来,close 不应被调
    expect(client.close).not.toHaveBeenCalled();
  });

  it('元数据行缺失/非 JSON → 抛(回落 COS)', async () => {
    const client = makeClient();
    (client.readAll as jest.Mock).mockReturnValue(toBase64('no newline here'));
    mockedGetClient.mockReturnValue(client);
    await expect(
      dialAndFetch(parseLanCandidate({ direct_candidates: [goodCandidate] })!, 1024),
    ).rejects.toThrow('metadata line missing');

    (client.readAll as jest.Mock).mockReturnValue(toBase64('not json\nbody'));
    await expect(
      dialAndFetch(parseLanCandidate({ direct_candidates: [goodCandidate] })!, 1024),
    ).rejects.toThrow('not JSON');
  });

  it('readAll 抛(含 too_large)→ 原样抛,close 仍被调(连接已建立)', async () => {
    const client = makeClient({
      readAll: jest.fn().mockImplementation(() => {
        throw new Error('too_large');
      }),
    });
    mockedGetClient.mockReturnValue(client);
    await expect(
      dialAndFetch(parseLanCandidate({ direct_candidates: [goodCandidate] })!, 10),
    ).rejects.toThrow('too_large');
    expect(client.close).toHaveBeenCalledWith('conn-1');
  });
});
