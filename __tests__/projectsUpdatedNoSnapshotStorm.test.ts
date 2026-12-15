/**
 * `projects.updated` 不得触发全量快照重载(2026-12-15 冻屏 RCA 头号原因)。
 *
 * 背景:AI 流式输出期间,服务端每段增量都会广播一次 `projects.updated`
 * (publishProjectState,节流 1s;同一函数在它之前还发了一帧带完整项目的
 * `project.updated`)。手机此前对 `projects.updated` 一律「丢掉帧内数据 →
 * HTTP 拉全量快照 → 整店替换 → 所有挂载屏重渲」——只要 AI 在吐字,手机就每秒把
 * 整个 App 的数据重载一遍,持续整个回合。
 *
 * 契约:
 *  - 帧里带单个项目(`project`)→ 增量应用该项目,不拉快照;
 *  - 只带计数/删除通知的批量变更(hello、状态同步、项目删除)→ 仍然走(去抖后的)
 *    全量刷新,因为没有可增量应用的数据。
 */
import { useControlCenterStore } from '../src/store/controlCenterStore';
import { serverProjectToClient } from '../src/store/internals';
import type {
  PlatformProjectSnapshot,
  PlatformTransportEvent,
} from '../src/services/platformTransport';

jest.mock('../src/services/platformTransport', () => ({
  platformTransport: {
    disconnect: jest.fn(),
    loadSnapshot: jest.fn(),
    connect: jest.fn(),
  },
}));

jest.useFakeTimers();

const serverProject = (overrides: Record<string, unknown> = {}) => ({
  id: 'p1',
  project_id: 'p1',
  user_id: 'u1',
  device_id: 'd1',
  name: 'rest1',
  path: '/home/node/rest1',
  branch: 'main',
  language: 'JavaScript',
  description: '',
  status: 'idle',
  last_active_at: '2026-12-15T00:00:00.000Z',
  ...overrides,
} as unknown as PlatformProjectSnapshot);

describe('projects.updated 不再触发全量快照风暴', () => {
  let refreshFromServer: jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.clearAllTimers();
    refreshFromServer = jest.fn().mockResolvedValue({ ok: true });
    useControlCenterStore.setState({
      serverMode: true,
      devices: [],
      projects: [serverProjectToClient(serverProject())],
      vibeRuns: [],
      events: [],
      refreshFromServer,
    });
  });

  it('带项目数据的帧:增量应用,不拉全量快照', () => {
    useControlCenterStore.getState().handleTransportEvent({
      type: 'projects.updated',
      deviceId: 'd1',
      project: serverProject({ name: 'rest1-renamed', branch: 'dev' }),
      raw: { type: 'projects.updated', device_id: 'd1' },
    } as unknown as PlatformTransportEvent);

    jest.advanceTimersByTime(1_000);

    expect(refreshFromServer).not.toHaveBeenCalled();
    const project = useControlCenterStore.getState().projects.find(p => p.id === 'p1');
    expect(project?.name).toBe('rest1-renamed');
    expect(project?.branch).toBe('dev');
  });

  it('带载荷的 projects.updated 紧跟同项目的 project.updated(结构性路由连发两帧):状态应用一次,事件不重复记', () => {
    const store = useControlCenterStore.getState();
    store.handleTransportEvent({
      type: 'project.updated',
      project: serverProject({ name: 'rest1-renamed' }),
      raw: { type: 'project.updated' },
    } as unknown as PlatformTransportEvent);
    store.handleTransportEvent({
      type: 'projects.updated',
      deviceId: 'd1',
      project: serverProject({ name: 'rest1-renamed' }),
      raw: { type: 'projects.updated', device_id: 'd1' },
    } as unknown as PlatformTransportEvent);

    const projectEvents = useControlCenterStore
      .getState()
      .events.filter(event => event.type === 'project.updated' && event.projectId === 'p1');
    expect(projectEvents).toHaveLength(1);
    expect(refreshFromServer).not.toHaveBeenCalled();
    expect(useControlCenterStore.getState().projects.find(p => p.id === 'p1')?.name).toBe(
      'rest1-renamed',
    );
  });

  it('单独到达的带载荷 projects.updated(前面没有同项目的 project.updated):照常记一条事件', () => {
    useControlCenterStore.getState().handleTransportEvent({
      type: 'projects.updated',
      deviceId: 'd1',
      project: serverProject({ name: 'rest1-solo' }),
      raw: { type: 'projects.updated', device_id: 'd1' },
    } as unknown as PlatformTransportEvent);

    const projectEvents = useControlCenterStore
      .getState()
      .events.filter(event => event.type === 'project.updated' && event.projectId === 'p1');
    expect(projectEvents).toHaveLength(1);
    expect(useControlCenterStore.getState().projects.find(p => p.id === 'p1')?.name).toBe(
      'rest1-solo',
    );
  });

  it('同一项目连续的 project.updated(活跃路径每秒一帧 / hello 逐项帧)只记一条事件,别的项目插在中间则各记各的', () => {
    const store = useControlCenterStore.getState();
    store.handleTransportEvent({
      type: 'project.updated',
      project: serverProject({ last_active_at: '2026-12-15T00:00:01.000Z' }),
      raw: { type: 'project.updated' },
    } as unknown as PlatformTransportEvent);
    store.handleTransportEvent({
      type: 'project.updated',
      project: serverProject({ last_active_at: '2026-12-15T00:00:02.000Z' }),
      raw: { type: 'project.updated' },
    } as unknown as PlatformTransportEvent);
    store.handleTransportEvent({
      type: 'project.updated',
      project: serverProject({ id: 'p2', project_id: 'p2', name: 'other' }),
      raw: { type: 'project.updated' },
    } as unknown as PlatformTransportEvent);
    store.handleTransportEvent({
      type: 'project.updated',
      project: serverProject({ last_active_at: '2026-12-15T00:00:03.000Z' }),
      raw: { type: 'project.updated' },
    } as unknown as PlatformTransportEvent);

    const feed = useControlCenterStore.getState().events.filter(event => event.type === 'project.updated');
    // p1 ×2 → 1 条;p2 ×1;p1 再来(p2 在中间隔开)→ 再记 1 条。
    expect(feed.map(event => event.projectId)).toEqual(['p1', 'p2', 'p1']);
    // 状态照常逐帧应用。
    expect(useControlCenterStore.getState().projects.find(p => p.id === 'p1')?.lastDeploy).toBe(
      '2026-12-15T00:00:03.000Z',
    );
  });

  it('流式期间每秒一帧:全程零次全量快照', () => {
    for (let second = 1; second <= 10; second += 1) {
      jest.advanceTimersByTime(1_000);
      useControlCenterStore.getState().handleTransportEvent({
        type: 'projects.updated',
        deviceId: 'd1',
        project: serverProject({
          last_active_at: `2026-12-15T00:00:${String(second).padStart(2, '0')}.000Z`,
        }),
        raw: {},
      } as unknown as PlatformTransportEvent);
    }
    jest.advanceTimersByTime(1_000);

    expect(refreshFromServer).not.toHaveBeenCalled();
  });

  it('只带计数的批量变更(hello / 状态同步):仍然去抖刷新一次', () => {
    useControlCenterStore.getState().handleTransportEvent({
      type: 'projects.updated',
      deviceId: 'd1',
      raw: { type: 'projects.updated', device_id: 'd1', count: 3 },
    } as unknown as PlatformTransportEvent);
    jest.advanceTimersByTime(100);
    useControlCenterStore.getState().handleTransportEvent({
      type: 'projects.updated',
      deviceId: 'd1',
      raw: { type: 'projects.updated', device_id: 'd1', count: 2 },
    } as unknown as PlatformTransportEvent);

    expect(refreshFromServer).not.toHaveBeenCalled();
    jest.advanceTimersByTime(300);
    expect(refreshFromServer).toHaveBeenCalledTimes(1);
  });

  it('项目删除通知:仍然去抖刷新', () => {
    useControlCenterStore.getState().handleTransportEvent({
      type: 'projects.updated',
      deviceId: 'd1',
      raw: { type: 'projects.updated', device_id: 'd1', deleted_project_id: 'p1' },
    } as unknown as PlatformTransportEvent);

    jest.advanceTimersByTime(300);
    expect(refreshFromServer).toHaveBeenCalledTimes(1);
  });

  it('非 serverMode(本地模式)下任何 projects.updated 都不刷新', () => {
    useControlCenterStore.setState({ serverMode: false });
    useControlCenterStore.getState().handleTransportEvent({
      type: 'projects.updated',
      deviceId: 'd1',
      raw: { type: 'projects.updated', device_id: 'd1', count: 3 },
    } as unknown as PlatformTransportEvent);

    jest.advanceTimersByTime(1_000);
    expect(refreshFromServer).not.toHaveBeenCalled();
  });
});
