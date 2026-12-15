type SocketHandler = (message: Record<string, unknown>) => void;

let socketHandler: SocketHandler | undefined;

jest.mock('../src/services/websocket', () => ({
  connectMobileSocket: jest.fn((handler: SocketHandler) => {
    socketHandler = handler;
    return { connected: true };
  }),
  disconnectMobileSocket: jest.fn(() => {
    socketHandler = undefined;
  }),
  getActiveSocket: jest.fn(() => ({ connected: true, send: jest.fn() })),
}));

import { platformTransport } from '../src/services/platformTransport';

describe('platformTransport realtime events', () => {
  beforeEach(() => {
    socketHandler = undefined;
    jest.clearAllMocks();
  });

  afterEach(() => {
    platformTransport.disconnect();
  });

  it('normalizes server terminal.closed messages', () => {
    const events: unknown[] = [];

    platformTransport.connect(event => {
      events.push(event);
    });
    socketHandler?.({
      type: 'terminal.closed',
      session_id: 'term-1',
    });

    expect(events).toEqual([
      {
        type: 'terminal.closed',
        sessionId: 'term-1',
        raw: {
          type: 'terminal.closed',
          session_id: 'term-1',
        },
      },
    ]);
  });

  it('normalizes ai.status messages without turning them into ai.error', () => {
    const events: unknown[] = [];

    platformTransport.connect(event => {
      events.push(event);
    });
    socketHandler?.({
      type: 'ai.status',
      session_id: 'ai-1',
      status: 'Reconnecting... 1/5',
    });

    expect(events).toEqual([
      {
        type: 'ai.status',
        sessionId: 'ai-1',
        status: 'Reconnecting... 1/5',
        raw: {
          type: 'ai.status',
          session_id: 'ai-1',
          status: 'Reconnecting... 1/5',
        },
      },
    ]);
  });

  it('surfaces a single-project payload on projects.updated and leaves bulk notices bare', () => {
    // publishProjectState 发的两帧:project.updated + projects.updated(同一个
    // 项目)。手机对带载荷的后者走增量应用,所以传输层必须把 project 透出来;
    // hello / 状态同步 / 删除路径的 projects.updated 只带计数,project 保持 undefined。
    const events: unknown[] = [];
    const project = { id: 'p1', project_id: 'p1', device_id: 'd1', name: 'rest1' };

    platformTransport.connect(event => {
      events.push(event);
    });
    socketHandler?.({ type: 'projects.updated', device_id: 'd1', project });
    socketHandler?.({ type: 'projects.updated', device_id: 'd1', count: 3 });

    expect(events).toEqual([
      { type: 'projects.updated', deviceId: 'd1', project, raw: { type: 'projects.updated', device_id: 'd1', project } },
      {
        type: 'projects.updated',
        deviceId: 'd1',
        raw: { type: 'projects.updated', device_id: 'd1', count: 3 },
      },
    ]);
  });
});
