import {
  CAPABILITIES,
  ENDPOINTS,
  GRAPH_LIB_ERROR_CODES,
} from '@tianshu/protocol';

/** graphLibrary 协议契约钉测（工作流团队共享批 Task 2，设计
 * 2026-12-28-graph-team-library-design.md §5.2）：capability 值、
 * graph-library/* 九端点字典（2026-12-30 移动端接入批加 pull）与错误码
 * 常量逐字钉住——server controller（Task 3）与桌面编排口/直通（Task 6）
 * 共同消费的唯一线上契约基准，名字漂移本测即红。键漂移的编译期面由
 * `as const` + 消费方编译兜底，本测钉运行时值。 */
describe('graphLibrary 协议契约', () => {
  it('CAPABILITIES 全表逐字（含 graphLibrary——误删任一能力域即红）', () => {
    expect([...CAPABILITIES]).toEqual([
      'chat',
      'provider',
      'graph',
      'runSessions',
      'files',
      'library',
      'monitor',
      // 一线团队鉴权批（2026-11-28）
      'team',
      // uitest 四期二线中心用例库批（2026-11-28）
      'caseLibrary',
      // uitest 四期四线团队凭据 vault 批（2026-11-29）
      'teamVault',
      // uitest 四期三线 server 执行批（2026-11-29）
      'uitestRun',
      // HK 批 3（2026-12-20）
      'hooks',
      // 工作流团队共享批（2026-12-28）：graph-library/* 九端点（2026-12-30
      // 移动端接入批加 pull）
      'graphLibrary',
    ]);
  });

  it('ENDPOINTS.graphLibrary = graph-library/* 九端点字典（kebab-case，照 uitestRun 先例；pull 为 2026-12-30 移动端接入批新增——无头端拉取编排）', () => {
    expect(ENDPOINTS.graphLibrary).toEqual({
      list: 'graph-library/list',
      get: 'graph-library/get',
      publish: 'graph-library/publish',
      sync: 'graph-library/sync',
      delete: 'graph-library/delete',
      versions: 'graph-library/versions',
      versionGet: 'graph-library/version-get',
      rollback: 'graph-library/rollback',
      pull: 'graph-library/pull',
    });
  });

  it('GRAPH_LIB_ERROR_CODES 八个错误码逐字（Task 3 产出 / Task 6 消费）', () => {
    expect([...GRAPH_LIB_ERROR_CODES]).toEqual([
      'GRAPH_LIB_VERSION_CONFLICT',
      'GRAPH_LIB_IN_USE',
      'GRAPH_LIB_NAME_TAKEN',
      'GRAPH_LIB_NOT_FOUND',
      'GRAPH_LIB_CLOSURE_MISSING',
      'GRAPH_LIB_CLOSURE_CYCLE',
      'GRAPH_LIB_SUBGRAPH_CONFLICT',
      'GRAPH_LIB_SUBGRAPH_UNPUBLISHED',
    ]);
  });
});
